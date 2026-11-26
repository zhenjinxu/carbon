import { serve } from "https://deno.land/std@0.175.0/http/server.ts";
import { format } from "https://deno.land/std@0.205.0/datetime/mod.ts";
import { nanoid } from "https://deno.land/x/nanoid@v3.0.0/mod.ts";
import z from "npm:zod@^3.24.1";
import { DB, getConnectionPool, getDatabaseClient } from "../lib/database.ts";
import { corsHeaders } from "../lib/headers.ts";
import { requirePermissions } from "../lib/supabase.ts";
import { credit, debit, journalReference } from "../lib/utils.ts";
import { getCurrentAccountingPeriod } from "../shared/get-accounting-period.ts";
import { getNextSequence } from "../shared/get-next-sequence.ts";
import { getDefaultPostingGroup } from "../shared/get-posting-group.ts";

const pool = getConnectionPool(1);
const db = getDatabaseClient<DB>(pool);

const payloadValidator = z.object({
  jobId: z.string(),
  userId: z.string(),
  companyId: z.string(),
});

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const payload = await req.json();
  const today = format(new Date(), "yyyy-MM-dd");

  try {
    const { jobId, userId, companyId } = payloadValidator.parse(payload);

    const client = await requirePermissions(req, companyId, userId, { update: "production" });

    const [accountingSettings, companyRecord] = await Promise.all([
      client
        .from("companySettings")
        .select("accountingEnabled")
        .eq("id", companyId)
        .single(),
      client
        .from("company")
        .select("companyGroupId")
        .eq("id", companyId)
        .single(),
    ]);

    const accountingEnabled = accountingSettings.data?.accountingEnabled ?? false;

    if (!accountingEnabled) {
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (companyRecord.error) throw new Error("Failed to fetch company");

    const accountDefaults = await getDefaultPostingGroup(client, companyId);
    if (accountDefaults?.error || !accountDefaults?.data) {
      throw new Error("Error getting account defaults");
    }

    await db.transaction().execute(async (trx) => {
      const wipLines = await trx
        .selectFrom("journalLine")
        .innerJoin("journal", "journal.id", "journalLine.journalId")
        .select([
          "journal.sourceType as sourceType",
          "journalLine.amount as amount",
        ])
        .where(
          "journalLine.accountId",
          "=",
          accountDefaults.data!.workInProgressAccount
        )
        .where("journalLine.documentId", "=", jobId)
        .where("journal.companyId", "=", companyId)
        .execute();

      const remainingWip = wipLines.reduce(
        (sum, line) => sum + Number(line.amount ?? 0),
        0
      );

      if (Math.abs(remainingWip) < 0.01) return;

      const job = await trx
        .selectFrom("job")
        .where("id", "=", jobId)
        .select(["jobId"])
        .executeTakeFirstOrThrow();

      const journalLineReference = nanoid();
      const varianceBuckets = {
        material: 0,
        laborAndMachine: 0,
        subcontracting: 0,
        other: 0,
      };

      for (const line of wipLines) {
        const amount = Number(line.amount ?? 0);
        if (Math.abs(amount) < 0.005) continue;

        if (line.sourceType === "Job Consumption") {
          varianceBuckets.material += amount;
        } else if (line.sourceType === "Production Event") {
          varianceBuckets.laborAndMachine += amount;
        } else if (
          line.sourceType === "Purchase Receipt" ||
          line.sourceType === "Purchase Invoice"
        ) {
          varianceBuckets.subcontracting += amount;
        } else {
          varianceBuckets.other += amount;
        }
      }

      const journalLineInserts: Array<{
        accountId: string;
        description: string;
        amount: number;
        quantity: number;
        documentType: "Job Close";
        documentId: string;
        documentLineReference: string;
        journalLineReference: string;
        companyId: string;
      }> = [];

      const addVariance = (
        amount: number,
        accountId: string | null | undefined,
        description: string
      ) => {
        if (Math.abs(amount) < 0.005) return;

        const isDebit = amount > 0;
        const absolute = Math.abs(amount);
        journalLineInserts.push({
          accountId: accountId ?? accountDefaults.data!.materialVarianceAccount,
          description,
          amount: isDebit
            ? debit("expense", absolute)
            : credit("expense", absolute),
          quantity: 0,
          documentType: "Job Close",
          documentId: jobId,
          documentLineReference: journalReference.to.job(jobId),
          journalLineReference,
          companyId,
        });
        journalLineInserts.push({
          accountId: accountDefaults.data!.workInProgressAccount,
          description: "WIP Account",
          amount: isDebit
            ? credit("asset", absolute)
            : debit("asset", absolute),
          quantity: 0,
          documentType: "Job Close",
          documentId: jobId,
          documentLineReference: journalReference.to.job(jobId),
          journalLineReference,
          companyId,
        });
      };

      const classifiedWip =
        varianceBuckets.material +
        varianceBuckets.laborAndMachine +
        varianceBuckets.subcontracting +
        varianceBuckets.other;
      varianceBuckets.other += remainingWip - classifiedWip;

      addVariance(
        varianceBuckets.material,
        accountDefaults.data!.materialVarianceAccount,
        "Material usage variance"
      );
      addVariance(
        varianceBuckets.laborAndMachine,
        accountDefaults.data!.laborAndMachineVarianceAccount,
        "Labor and machine variance"
      );
      addVariance(
        varianceBuckets.subcontracting,
        accountDefaults.data!.subcontractingVarianceAccount,
        "Subcontracting variance"
      );
      addVariance(
        varianceBuckets.other,
        accountDefaults.data!.materialVarianceAccount,
        "Unclassified production variance"
      );

      const accountingPeriodId = await getCurrentAccountingPeriod(
        client,
        companyId,
        db
      );

      const journalEntryId = await getNextSequence(
        trx,
        "journalEntry",
        companyId
      );

      const journalResult = await trx
        .insertInto("journal")
        .values({
          journalEntryId,
          accountingPeriodId,
          description: `Job Close Variance ${job.jobId}`,
          postingDate: today,
          companyId,
          sourceType: "Job Close",
          status: "Posted",
          postedAt: new Date().toISOString(),
          postedBy: userId,
          createdBy: userId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("journalLine")
        .values(
          journalLineInserts.map((line) => ({
            ...line,
            journalId: journalResult.id,
          }))
        )
        .execute();
    });

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

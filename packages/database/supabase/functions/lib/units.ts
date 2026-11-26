import type { KyselyDbTx } from "./postgres/index.ts";

/**
 * Units of measure are either countable (pieces, sheets, rolls...) or
 * continuous (kg, m, l...). Only countable quantities may be rounded up: a
 * requirement of 2.2 kg of plate must stay 2.2 kg, while 2.2 pieces must become
 * 3 pieces.
 *
 * The standard catalogue ships countable and continuous units, so the defaults
 * below cover every seeded tenant. Tenants that add their own units (件, 张,
 * 根...) declare the behaviour in `unitOfMeasure.customFields.discrete`, which
 * always wins over the default. Units that are neither in the standard list nor
 * flagged are treated as continuous so requirement quantities stay exact.
 */
const STANDARD_DISCRETE_CODES = new Set([
  "EA",
  "CS",
  "PK",
  "PL",
  "RL",
  "BX",
  "BG",
  "DR",
]);

const STANDARD_CONTINUOUS_CODES = new Set([
  "GL",
  "LT",
  "OZ",
  "LB",
  "TN",
  "YD",
  "MT",
  "INCH",
  "FOOT",
]);

export function isDiscreteUnitOfMeasure(
  code: string,
  customFields: unknown
): boolean {
  const flag = (customFields as Record<string, unknown> | null)?.discrete;
  if (typeof flag === "boolean") return flag;
  if (STANDARD_CONTINUOUS_CODES.has(code)) return false;
  return STANDARD_DISCRETE_CODES.has(code);
}

export async function getDiscreteUnitOfMeasureCodes(
  db: KyselyDbTx
): Promise<Set<string>> {
  const units = await db
    .selectFrom("unitOfMeasure")
    .select(["code", "customFields"])
    .execute();

  const discrete = new Set<string>();
  for (const unit of units) {
    if (unit.code && isDiscreteUnitOfMeasure(unit.code, unit.customFields)) {
      discrete.add(unit.code);
    }
  }
  return discrete;
}

/**
 * Round a requirement up to a whole unit only when the unit is countable.
 */
export function roundRequirementUp(
  quantity: number,
  unitOfMeasureCode: string | null | undefined,
  discreteUnitOfMeasureCodes: Set<string>
): number {
  if (!unitOfMeasureCode) return quantity;
  return discreteUnitOfMeasureCodes.has(unitOfMeasureCode)
    ? Math.ceil(quantity)
    : quantity;
}

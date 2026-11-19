import type { AvatarProps } from "@carbon/react";
import { HStack } from "@carbon/react";
import { Trans } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { usePeople } from "~/stores";
import Avatar from "./Avatar";

type EmployeeAvatarProps = AvatarProps & {
  employeeId: string | null;
  className?: string;
  withName?: boolean;
};

const EmployeeAvatar = ({
  employeeId,
  size,
  withName = true,
  className,
  ...props
}: EmployeeAvatarProps) => {
  const [people] = usePeople();
  // The people store is filled from client data, so names are unavailable
  // during SSR. Render the name only after mount (SSR and the first client
  // render both show the avatar alone) to avoid a hydration text mismatch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!employeeId) return null;

  if (employeeId === "system") {
    return (
      <HStack className="truncate no-underline hover:no-underline">
        <Avatar size={size ?? "xs"} path={undefined} />
        {withName && (
          <span>
            <Trans>System</Trans>
          </span>
        )}
      </HStack>
    );
  }

  const person = mounted ? people.find((p) => p.id === employeeId) : undefined;

  if (!person) {
    return <Avatar size={size ?? "xs"} path={undefined} />;
  }

  return (
    <HStack className="truncate no-underline hover:no-underline">
      <Avatar
        size={size ?? "xs"}
        path={person.avatarUrl ?? undefined}
        name={person?.name ?? ""}
      />
      {withName && <span>{person.name}</span>}
    </HStack>
  );
};

export default EmployeeAvatar;

"use client";

import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ROLE_LABEL, ROLES, type MemberRole } from "@/lib/types";

const items = ROLES.map((role) => ({ value: role, label: ROLE_LABEL[role] }));

export function RoleSelect({
  value,
  onChange,
  disabled,
  allowOwner = true,
  id,
}: {
  value: MemberRole;
  onChange: (role: MemberRole) => void;
  disabled?: boolean;
  allowOwner?: boolean;
  id?: string;
}) {
  const options = allowOwner ? items : items.filter((i) => i.value !== "OWNER");
  return (
    <Select items={options} value={value} onValueChange={(v) => v && onChange(v as MemberRole)} disabled={disabled}>
      <SelectTrigger id={id} size="sm" className="w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

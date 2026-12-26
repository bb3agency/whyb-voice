import { clientAuthn } from "@/lib/authn/clientAuthn";

/** `PERSON_NAME_MAX` in `apps/api/tenancy/models.py`. */
export const OWN_NAME_MAX = 200;

/** Set the name this person's team sees. The new name is read back from `GET /v1/me`. */
export async function setOwnName(name: string): Promise<void> {
  await clientAuthn.request<{ changed: boolean }>("/name", { method: "POST", body: { name } });
}

// deno test supabase/functions/buy-license/statut.test.ts
import { lireStatut } from "./statut.ts"

function attendre(statut: unknown, paid: boolean, failed: boolean) {
  const r = lireStatut(statut)
  if (r.paid !== paid || r.failed !== failed) {
    throw new Error(`${statut} -> paid=${r.paid} failed=${r.failed}, attendu paid=${paid} failed=${failed}`)
  }
}

Deno.test("paid : paiement reussi", () => attendre("paid", true, false))

Deno.test("no paid : pas encore paye, la commande reste en attente", () => attendre("no paid", false, false))

Deno.test("pending ou absent : en attente", () => {
  attendre("pending", false, false)
  attendre(undefined, false, false)
})

Deno.test("echec definitif", () => {
  for (const s of ["failure", "cancelled", "echec", "FAILURE"]) attendre(s, false, true)
})

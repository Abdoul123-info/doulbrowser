// deno test supabase/functions/buy-license/telephone.test.ts
import { numeroPourPaiement } from "./telephone.ts"

function attendre(entree: string, attendu: string) {
  const r = numeroPourPaiement(entree)
  if (r !== attendu) throw new Error(`"${entree}" -> "${r}", attendu "${attendu}"`)
}

Deno.test("numero vide : MoneyFusion refuse un numeroSend vide, on envoie un numero neutre", () => {
  attendre("", "00000000")
  attendre("   ", "00000000")
})

Deno.test("numero saisi : envoye tel quel", () => attendre("96000000", "96000000"))

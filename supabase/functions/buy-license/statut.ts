// Lecture du statut renvoye par MoneyFusion (pay.moneyfusion.net/paiementNotif).
// "no paid" = pas (encore) paye : la commande reste "pending", sinon la page merci et
// l'appli cessent de verifier alors que le client peut encore valider son paiement.
export function lireStatut(statut: unknown): { paid: boolean; failed: boolean } {
  const st = String(statut ?? "").toLowerCase()
  return {
    paid: st === "paid",
    failed: st === "failure" || st === "cancelled" || st === "echec"
  }
}

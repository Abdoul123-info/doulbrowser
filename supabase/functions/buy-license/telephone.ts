// Numero envoye a MoneyFusion (champ "numeroSend").
// Un numero vide a fait echouer la creation du paiement (test du 2026-12-06) alors que la
// page de vente le presente comme optionnel. Le vrai numero a debiter est saisi sur la
// page de paiement MoneyFusion ; celui-ci ne sert qu'a identifier la commande.
export function numeroPourPaiement(phone: string): string {
  return phone.trim() || "00000000"
}

/** Queue messages. Each one can be rebuilt from D1 by the sweep, so losing one only delays work. */
export type Message =
  | { readonly kind: "publish"; readonly publicationId: string; readonly claimToken: string }
  | { readonly kind: "reconcile"; readonly publicationId: string }
  | { readonly kind: "refresh"; readonly channelId: string }
  | { readonly kind: "health"; readonly channelId: string }

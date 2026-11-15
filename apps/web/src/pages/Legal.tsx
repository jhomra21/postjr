import { createMemo, Errored, Loading } from "solid-js"
import { getHealth } from "../api.ts"

/**
 * What Meta's data-deletion callback hands the person: a code that opens this answer, shown without signing in. The privacy,
 * terms and data-deletion text lives on the public site (apps/site/src/legal-pages.ts); the Worker redirects the app's own
 * /privacy, /terms and /data-deletion there, except a deletion address with a code.
 */
const DeletionStatus = (props: { code: string }) => {
  const request = createMemo(async () => {
    const response = await fetch(`/v1/meta/deletions/${encodeURIComponent(props.code)}`)

    if (!response.ok) throw new Error("not found")

    // SAFETY: the Worker's deletionStatus (apps/worker/src/meta-callbacks.ts) answers exactly these fields.
    return (await response.json()) as { network: string; requestedAt: number }
  })

  const site = createMemo(() => getHealth())

  return (
    <main class="mx-auto max-w-2xl space-y-4 px-4 py-12 t-body text-foreground">
      <a class="text-muted-foreground underline" href="/">PostJr</a>
      <h1 class="title">Deletion request</h1>
      <Errored fallback={<p role="alert">There is no deletion request with the code <strong>{props.code}</strong>. Check the code you were given.</p>}>
        <Loading fallback={<p class="text-muted-foreground">Checking…</p>}>
          <>
            <p role="status">Your deletion request <strong>{props.code}</strong> is complete. PostJr removed the tokens, name and picture it held for your {request().network === "instagram" ? "Instagram" : "Threads"} account on {new Date(request().requestedAt).toLocaleDateString("en", { dateStyle: "long" })}.</p>
            <p>Posts that were already published stay on the network; delete them there. More in <a class="underline" href={`${site().siteUrl}/data-deletion`}>Deleting your data</a>.</p>
          </>
        </Loading>
      </Errored>
    </main>
  )
}

/** The status page for this address, if it is one: only /data-deletion with a code stays in the app. */
export const legalPage = (pathname: string, search: string) => {
  const code = pathname === "/data-deletion" ? new URLSearchParams(search).get("code") : null

  return code ? () => <DeletionStatus code={code} /> : undefined
}

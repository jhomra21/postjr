import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { buttonVariants } from "../ui/button.tsx"

/** Any address the router does not know, seen while signed in. */
export const NotFound = () => (
  <>
    <PageHeader title="Page not found" finding="There is nothing at this address." />
    <PageBody>
      <a class={buttonVariants({ variant: "secondary" })} href="/agenda">Go to Agenda</a>
    </PageBody>
  </>
)

import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { Card } from "../ui/card.tsx"

/** The board comes in the next phase; until then, groups are managed on the Accounts page. */
export const Canvas = () => (
  <>
    <PageHeader title="Canvas" finding="Your accounts on a board, grouped the way you post." />
    <PageBody>
      <Card class="max-w-xl space-y-3 p-5 text-sm">
        <p>The canvas is coming. It lays your accounts out in groups on a board, and a post you pick fans out to the accounts it went to.</p>
        <p class="text-muted-foreground">
          Groups already exist: make them on the <a class="link" href="/accounts">Accounts</a> page, and a group marked as a publish target shows up as one choice when you compose.
        </p>
      </Card>
    </PageBody>
  </>
)

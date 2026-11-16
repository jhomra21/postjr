/** The word beside a recipient chip or a version tab whose copy goes as a draft: a dot and "Draft", so no color carries it alone. */
export const DraftMark = () => (
  <>
    <span class="sr-only"> · </span>
    <i class="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
    <span class="font-normal text-primary" data-testid="draft-mark">Draft</span>
  </>
)

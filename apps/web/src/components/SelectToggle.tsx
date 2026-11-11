import { Button } from "../ui/button.tsx"
import { Icon } from "./Icons.tsx"

/** "Select" / "Done": turns a list's checkboxes on and off. A ghost button with a box icon, so it reads as a control and not as a caption. */
export const SelectToggle = (props: { on: boolean; onToggle: () => void }) => (
  <Button variant="ghost" size="sm" class="h-8 shrink-0 text-foreground" aria-pressed={props.on ? "true" : "false"} onClick={props.onToggle}>
    <Icon name="select" />
    {props.on ? "Done" : "Select"}
  </Button>
)

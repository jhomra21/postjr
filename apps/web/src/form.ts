/** A text field's value. A file input or a missing field gives "", never "[object File]" or "null". */
export const field = (form: HTMLFormElement | FormData, name: string) => {
  const value = (form instanceof FormData ? form : new FormData(form)).get(name)
  return typeof value === "string" ? value : ""
}

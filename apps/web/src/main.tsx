import { render } from "@solidjs/web"
import { App } from "./App.tsx"
import { Router } from "./router.ts"
import "./styles.css"

render(() => <Router>{(props) => <App>{props.children}</App>}</Router>, document.getElementById("app")!)

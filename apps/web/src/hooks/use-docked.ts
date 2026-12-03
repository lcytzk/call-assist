import { createContext, useContext } from "react"

/** True inside a dock panel: the dock draws the card and the title, so the content drops its own. */
export const DockedContext = createContext(false)

export const useDocked = () => useContext(DockedContext)

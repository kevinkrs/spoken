import { assertEquals } from "jsr:@std/assert@1"
import { TEMPLATES } from "./templates.ts"

// The client renders with react-markdown without GFM, so "- [ ]" would show as literal brackets.
Deno.test("no template asks for checkbox task lists", () => {
  for (const [id, prompt] of Object.entries(TEMPLATES)) {
    assertEquals(/\[ \]/.test(prompt), false, id)
  }
})

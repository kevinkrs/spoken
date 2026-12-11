import { assertEquals, assertThrows } from "jsr:@std/assert@1"
import { isAudioMime, numberEnv } from "./limits.ts"
import { templatePrompt, TEMPLATES } from "./templates.ts"

Deno.test("numberEnv falls back when unset or empty and fails closed on bad values", () => {
  assertEquals(numberEnv(() => undefined, "X", 30), 30)
  assertEquals(numberEnv(() => "", "X", 30), 30)
  assertEquals(numberEnv(() => "2", "X", 30), 2)
  for (const bad of ["lots", "-1", "Infinity"]) {
    assertThrows(() => numberEnv(() => bad, "X", 30), Error, "X must be a non-negative number")
  }
})

Deno.test("isAudioMime accepts audio types only", () => {
  for (const ok of ["audio/webm", "audio/webm;codecs=opus", "audio/x-m4a", "audio/mp4"]) {
    assertEquals(isAudioMime(ok), true, ok)
  }
  for (const bad of ["", "video/webm", "text/plain", "audio/", "xaudio/webm"]) {
    assertEquals(isAudioMime(bad), false, bad)
  }
})

Deno.test("templatePrompt returns own templates only", () => {
  assertEquals(templatePrompt("todo"), TEMPLATES.todo)
  for (const bad of ["nope", "__proto__", "toString", 1, null, undefined]) {
    assertEquals(templatePrompt(bad), undefined)
  }
})

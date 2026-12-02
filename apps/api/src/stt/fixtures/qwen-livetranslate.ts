import { dashscopeAnswer, dashscopeGreet, dashscopeIsAudio, dashscopeScenarios } from "./qwen.ts"
import type { FailureScenario, ProviderFixture } from "./scenario.ts"

/**
 * Qwen3.8-LiveTranslate: https://www.alibabacloud.com/help/en/model-studio/qwen3-5-livetranslate-flash-realtime
 * Its errors are DashScope's (see qwen.ts). The page documents a rate limit as a close with code 1007 and the reason
 * "Requests rate limit exceeded, please try again later."
 */
const ownScenarios: FailureScenario[] = [
  { name: "rate limit as a 1007 close", behaviour: { kind: "close", code: 1007, reason: "Requests rate limit exceeded, please try again later." }, outcome: "retry", said: ["1007", "Requests rate limit exceeded"], keyCheck: ["连接被关闭"] },
]

export const qwenLiveTranslateFixture: ProviderFixture = {
  id: "qwen-livetranslate",
  docs: ["https://www.alibabacloud.com/help/en/model-studio/qwen3-5-livetranslate-flash-realtime", "https://www.alibabacloud.com/help/en/model-studio/error-code"],
  greet: dashscopeGreet,
  answer: dashscopeAnswer,
  isAudio: dashscopeIsAudio,
  scenarios: [...dashscopeScenarios, ...ownScenarios],
  httpKeyChecks: [],
}

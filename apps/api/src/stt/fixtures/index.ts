import { elevenlabsFixture } from "./elevenlabs.ts"
import { qwenFixture } from "./qwen.ts"
import { qwenLiveTranslateFixture } from "./qwen-livetranslate.ts"
import type { ProviderFixture } from "./scenario.ts"
import { sonioxFixture } from "./soniox.ts"

/** Every STT provider must have an entry here with the failure shapes its documentation describes. */
export const PROVIDER_FIXTURES: ProviderFixture[] = [qwenLiveTranslateFixture, elevenlabsFixture, qwenFixture, sonioxFixture]

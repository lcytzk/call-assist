import { MAX_KEYTERM_LENGTH, MAX_KEYTERMS } from "@api/stt/keyterm-limits"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@workspace/ui/components/dialog"
import { cn } from "@workspace/ui/lib/utils"
import { CircleHelp } from "lucide-react"
import { RECOGNIZERS, type RecognizerId } from "@/lib/recognizers"

const EXAMPLE = "鳥貴族, 田中, 生ビール, 個室, 渋谷店, 予約金"

const HOW_EACH_USES_IT: Record<RecognizerId, string> = {
  "qwen-livetranslate": "识别不使用关键词（接口没有这个参数），只用于建议回复。",
  elevenlabs: `作为识别提示发给服务，每个最多 ${MAX_KEYTERM_LENGTH} 字、最多 ${MAX_KEYTERMS} 个，超出的不使用。通话主题不发送。`,
  qwen: "和通话主题一起作为识别语料发给服务，合计最多 4000 字，超出的被截掉。",
  soniox: "作为识别词汇发给服务；通话主题也作为背景文字一起发送（最多 9000 字）。",
  "qwen-local": "不使用：实测给本地模型加提示词没有认得更准，偶尔反而改错别的字。关键词仍会带给翻译和建议回复的模型。",
}

export function KeytermsHelp({ recognizer }: { recognizer?: RecognizerId }) {
  return (
    <Dialog>
      <DialogTrigger
        aria-label="关键词怎么填"
        className="grid size-6 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CircleHelp className="size-4" aria-hidden />
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>关键词怎么填</DialogTitle>
        <div className="flex flex-col gap-3 text-sm leading-relaxed">
          <p>
            <b className="font-medium">是什么：</b>这通电话里会出现的专有名词，帮识别服务把它们认对，也会带给建议回复和翻译的模型。
          </p>
          <div>
            <p>
              <b className="font-medium">怎么写：</b>写对方会说出口的日语写法（汉字或片假名），不是中文翻译；用逗号分隔；几个到十几个就够；只写词，不写整句。
            </p>
            <p className="mt-1 rounded-md bg-muted px-2 py-1 text-xs" lang="ja">
              例：{EXAMPLE}
            </p>
          </div>
          <div>
            <b className="font-medium">各识别服务怎么用：</b>
            <ul className="mt-1 flex flex-col gap-1">
              {RECOGNIZERS.map((item) => (
                <li
                  key={item.id}
                  className={cn("rounded-md border border-transparent px-2 py-1", item.id === recognizer && "border-primary/40 bg-primary/5")}
                >
                  <span className="font-medium">{item.label}</span>
                  {item.id === recognizer && <span className="ml-1.5 text-xs text-primary">当前</span>}
                  <span className="block text-muted-foreground">{HOW_EACH_USES_IT[item.id]}</span>
                </li>
              ))}
            </ul>
          </div>
          <p>
            <b className="font-medium">主题和关键词：</b>主题写你要办的事（中文），关键词写对方会说的专有名词（日语）。
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

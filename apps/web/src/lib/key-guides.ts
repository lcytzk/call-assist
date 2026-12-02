export interface KeyGuide {
  label: string
  steps: string[]
  links: { label: string; href: string }[]
  note?: string
}

export const KEY_GUIDES: Record<string, KeyGuide> = {
  ELEVENLABS_API_KEY: {
    label: "ElevenLabs API key",
    steps: [
      "在 elevenlabs.io 注册（免费版每月含约 2.5 小时实时识别，官网宣传页称注册无需信用卡）",
      "登录后打开 Developers → API Keys，新建一个 key（权限至少包含 Speech to Text）",
      "复制粘贴到上面保存",
    ],
    links: [
      { label: "注册", href: "https://elevenlabs.io/app/sign-up" },
      { label: "价格", href: "https://elevenlabs.io/pricing/api" },
    ],
  },
  DASHSCOPE_API_KEY: {
    label: "阿里云 API key（百炼 / Model Studio）",
    steps: [
      "国内用户：在 bailian.console.aliyun.com（阿里云百炼）开通并创建 API Key",
      "国际站：在 modelstudio.console.alibabacloud.com（新加坡）开通，有新用户免费额度，可开「仅使用免费额度」，用完自动停",
      "同传模型（qwen3.8-livetranslate）和纯识别模型（qwen3-asr）可以分别有额度、分别欠费，检测会按模型分开显示",
      "两个地域的 key 都能用，保存后自动识别是国内还是国际",
    ],
    links: [
      { label: "百炼控制台（国内）", href: "https://bailian.console.aliyun.com/" },
      { label: "Model Studio（国际）", href: "https://modelstudio.console.alibabacloud.com/" },
      { label: "免费额度说明", href: "https://www.alibabacloud.com/help/en/model-studio/new-free-quota" },
    ],
  },
  SONIOX_API_KEY: {
    label: "Soniox API key",
    steps: ["在 console.soniox.com 注册", "新账号已不送免费额度，按量计费，实时识别约 $0.12/小时", "在 API Keys 里新建 key，粘贴到上面保存"],
    links: [
      { label: "控制台", href: "https://console.soniox.com/" },
      { label: "价格", href: "https://soniox.com/pricing" },
    ],
  },
  DEEPSEEK_API_KEY: {
    label: "DeepSeek API key",
    steps: [
      "在 platform.deepseek.com 注册",
      "在「充值」页先充值（可用支付宝、微信支付、PayPal 或银行卡，先充后扣，充少量即可）",
      "在 API keys 页创建 key，粘贴到上面保存",
    ],
    links: [
      { label: "平台", href: "https://platform.deepseek.com/" },
      { label: "常见问题", href: "https://api-docs.deepseek.com/faq" },
    ],
  },
}

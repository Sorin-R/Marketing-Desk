import type { ProviderInfo } from "../../shared/types.ts";

interface Provider extends ProviderInfo {
  /** "openai" is the older request format that most services copied. OpenAI itself has a newer one. */
  adapter: "anthropic" | "openai" | "openai-responses" | "gemini" | "chatgpt";
  /** Newer OpenAI models only accept max_completion_tokens. Most others only know max_tokens. */
  maxTokensField?: "max_completion_tokens";
  /** The provider enforces a JSON shape by itself. Others get the shape in the prompt. */
  nativeJson?: boolean;
  /** Its models read PDF files as they are, with pictures and tables. */
  readsPdf?: boolean;
  /** The provider has no model list, so the user types the model name. */
  noModelList?: boolean;
  /**
   * Dollars for one search of the web by the provider itself, from the public price lists of 27 December 2026.
   * Not for Gemini: Google does not allow an app to visit the websites that its search has found.
   */
  search?: number;
  /** It makes videos and cannot write. So it is nowhere among the models for text. */
  makesOnly?: true;
}

const main = "Main providers";
const hosts = "Many models, one key";
const cloud = "Cloud platforms";
const asia = "Asia";
const other = "Other regions";
const local = "Free, on your own computer";

/** Docker containers reach programs on the host through this name, not through 127.0.0.1. */
const here = process.env.LOCAL_LLM_HOST ?? "127.0.0.1";

export const PROVIDERS: Provider[] = [
  { id: "anthropic", name: "Anthropic (Claude)", group: main, adapter: "anthropic", baseUrl: "https://api.anthropic.com", needsKey: true, keyUrl: "https://platform.claude.com/settings/keys", nativeJson: true, readsPdf: true, search: 0.01 },
  { id: "openai", name: "OpenAI", group: main, adapter: "openai-responses", baseUrl: "https://api.openai.com/v1", needsKey: true, keyUrl: "https://platform.openai.com/api-keys", nativeJson: true, readsPdf: true, search: 0.01 },
  { id: "chatgpt", name: "ChatGPT plan", group: main, adapter: "chatgpt", baseUrl: "https://api.openai.com/v1", needsKey: false, signIn: "plan", nativeJson: true, readsPdf: true, search: 0, note: "Your ChatGPT Plus or Pro subscription pays, so you need no API key. It writes, chats and searches the web. Pictures and voices still need an API key from OpenAI or Google." },
  { id: "gemini", name: "Google Gemini", group: main, adapter: "gemini", baseUrl: "https://generativelanguage.googleapis.com", needsKey: true, keyUrl: "https://aistudio.google.com/apikey", nativeJson: true, readsPdf: true },
  { id: "xai", name: "xAI (Grok)", group: main, adapter: "openai", baseUrl: "https://api.x.ai/v1", needsKey: true, keyUrl: "https://console.x.ai" },
  { id: "mistral", name: "Mistral", group: main, adapter: "openai", baseUrl: "https://api.mistral.ai/v1", needsKey: true, keyUrl: "https://console.mistral.ai/api-keys" },
  { id: "deepseek", name: "DeepSeek", group: main, adapter: "openai", baseUrl: "https://api.deepseek.com/v1", needsKey: true, keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "cohere", name: "Cohere", group: main, adapter: "openai", baseUrl: "https://api.cohere.ai/compatibility/v1", needsKey: true, keyUrl: "https://dashboard.cohere.com/api-keys" },
  { id: "perplexity", name: "Perplexity", group: main, adapter: "openai", baseUrl: "https://api.perplexity.ai", needsKey: true, keyUrl: "https://www.perplexity.ai/settings/api", noModelList: true },

  { id: "openrouter", name: "OpenRouter", group: hosts, adapter: "openai", baseUrl: "https://openrouter.ai/api/v1", needsKey: true, keyUrl: "https://openrouter.ai/keys", note: "One account for hundreds of models, some of them free.", signIn: "key", readsPdf: true, search: 0.007 },
  { id: "groq", name: "Groq", group: hosts, adapter: "openai", baseUrl: "https://api.groq.com/openai/v1", needsKey: true, keyUrl: "https://console.groq.com/keys" },
  { id: "cerebras", name: "Cerebras", group: hosts, adapter: "openai", baseUrl: "https://api.cerebras.ai/v1", needsKey: true, keyUrl: "https://cloud.cerebras.ai" },
  { id: "together", name: "Together AI", group: hosts, adapter: "openai", baseUrl: "https://api.together.xyz/v1", needsKey: true, keyUrl: "https://api.together.ai/settings/api-keys" },
  { id: "fireworks", name: "Fireworks AI", group: hosts, adapter: "openai", baseUrl: "https://api.fireworks.ai/inference/v1", needsKey: true, keyUrl: "https://app.fireworks.ai/settings/users/api-keys" },
  { id: "nvidia", name: "NVIDIA NIM", group: hosts, adapter: "openai", baseUrl: "https://integrate.api.nvidia.com/v1", needsKey: true, keyUrl: "https://build.nvidia.com" },
  { id: "huggingface", name: "Hugging Face", group: hosts, adapter: "openai", baseUrl: "https://router.huggingface.co/v1", needsKey: true, keyUrl: "https://huggingface.co/settings/tokens" },

  { id: "bedrock", name: "AWS Bedrock", group: cloud, adapter: "openai", baseUrl: "https://bedrock-mantle.us-east-1.api.aws/v1", needsKey: true, editUrl: true, note: "Use a Bedrock API key, and change us-east-1 to your region." },
  { id: "azure", name: "Azure OpenAI", group: cloud, adapter: "openai", baseUrl: "https://YOUR-RESOURCE.openai.azure.com/openai/v1", needsKey: true, editUrl: true, maxTokensField: "max_completion_tokens", nativeJson: true, note: "Replace YOUR-RESOURCE. The model is your deployment name." },
  { id: "vertex", name: "Google Vertex AI", group: cloud, adapter: "gemini", baseUrl: "https://aiplatform.googleapis.com", needsKey: true, nativeJson: true, readsPdf: true, noModelList: true, note: "Use a Vertex AI API key." },

  { id: "qwen", name: "Alibaba Qwen", group: asia, adapter: "openai", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", needsKey: true, editUrl: true, note: "This is the international address. Accounts in mainland China use dashscope.aliyuncs.com." },
  { id: "moonshot", name: "Moonshot (Kimi)", group: asia, adapter: "openai", baseUrl: "https://api.moonshot.ai/v1", needsKey: true, editUrl: true, note: "Accounts in mainland China use api.moonshot.cn." },
  { id: "zai", name: "Z.ai (GLM)", group: asia, adapter: "openai", baseUrl: "https://api.z.ai/api/paas/v4", needsKey: true },
  { id: "minimax", name: "MiniMax", group: asia, adapter: "openai", baseUrl: "https://api.minimax.io/v1", needsKey: true },
  { id: "baidu", name: "Baidu (ERNIE)", group: asia, adapter: "openai", baseUrl: "https://qianfan.baidubce.com/v2", needsKey: true },
  { id: "tencent", name: "Tencent (Hunyuan)", group: asia, adapter: "openai", baseUrl: "https://api.hunyuan.cloud.tencent.com/v1", needsKey: true },
  { id: "bytedance", name: "ByteDance (Doubao, Seed)", group: asia, adapter: "openai", baseUrl: "https://ark.ap-southeast.bytepluses.com/api/v3", needsKey: true, editUrl: true, note: "This is the international address. Accounts in mainland China use ark.cn-beijing.volces.com." },
  { id: "upstage", name: "Upstage (Solar)", group: asia, adapter: "openai", baseUrl: "https://api.upstage.ai/v1", needsKey: true },
  { id: "naver", name: "Naver (HyperCLOVA X)", group: asia, adapter: "openai", baseUrl: "https://clovastudio.stream.ntruss.com/v1/openai", needsKey: true },

  { id: "sarvam", name: "Sarvam (India)", group: other, adapter: "openai", baseUrl: "https://api.sarvam.ai/v1", needsKey: true },
  { id: "yandex", name: "YandexGPT", group: other, adapter: "openai", baseUrl: "https://llm.api.cloud.yandex.net/v1", needsKey: true },

  { id: "ollama", name: "Ollama", group: local, adapter: "openai", baseUrl: `http://${here}:11434/v1`, needsKey: false, editUrl: true, note: "Free. Install Ollama, then download a model with: ollama pull MODEL" },
  { id: "lmstudio", name: "LM Studio", group: local, adapter: "openai", baseUrl: `http://${here}:1234/v1`, needsKey: false, editUrl: true, note: "Free. Start the local server inside LM Studio first." },
  { id: "llamacpp", name: "llama.cpp", group: local, adapter: "openai", baseUrl: `http://${here}:8080/v1`, needsKey: false, editUrl: true },
  { id: "vllm", name: "vLLM", group: local, adapter: "openai", baseUrl: `http://${here}:8000/v1`, needsKey: false, editUrl: true },

  { id: "higgsfield", name: "Higgsfield", group: other, adapter: "openai", baseUrl: "https://api.higgsfield.ai", needsKey: true, keyUrl: "https://open.higgsfield.ai", noModelList: true, makesOnly: true },
  { id: "custom", name: "Custom (OpenAI-compatible)", group: "Anything else", adapter: "openai", baseUrl: "https://", needsKey: false, editUrl: true, note: "Any service that accepts OpenAI-style requests." },
];

const byId = new Map(PROVIDERS.map((p) => [p.id, p]));

export function provider(id: string): Provider {
  const p = byId.get(id);
  if (!p) throw new Error(`Unknown provider: ${id}`);
  return p;
}

export function publicProviders(): (ProviderInfo & { noModelList: boolean })[] {
  return PROVIDERS.filter((p) => !p.makesOnly).map(({ id, name, group, baseUrl, needsKey, keyUrl, note, editUrl, signIn, noModelList }) => ({
    id, name, group, baseUrl, needsKey, keyUrl, note, editUrl, signIn, noModelList: !!noModelList,
  }));
}

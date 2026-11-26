declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    MEUDANFE_API_KEY?: string;
    SFT_API_BASE_URL?: string;
    SFT_CREDENTIAL_KEY?: string;
    XML_COLLECTOR_TOKEN?: string;
    XML_WORKER_URL?: string;
  }
}

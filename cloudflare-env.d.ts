declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    MEUDANFE_API_KEY?: string;
    SFT_API_BASE_URL?: string;
    SFT_CREDENTIAL_KEY?: string;
    CRM_COMPARE_TOKEN?: string;
  }
}

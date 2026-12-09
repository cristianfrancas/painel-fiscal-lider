import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const uploadedDocuments = sqliteTable("uploaded_documents", {
  key: text("key").primaryKey(),
  payload: text("payload").notNull(),
  sourceFilename: text("source_filename").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const cancellationExclusions = sqliteTable("cancellation_exclusions", {
  key: text("key").primaryKey(),
  payload: text("payload").notNull(),
  excludedAt: text("excluded_at").notNull(),
  excludedBy: text("excluded_by").notNull(),
});

export const imports = sqliteTable("imports", {
  id: text("id").primaryKey(),
  filename: text("filename").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  sourceRows: integer("source_rows").notNull(),
  documents: integer("documents").notNull(),
  inserted: integer("inserted").notNull(),
  updated: integer("updated").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
});

export const allowedViewers = sqliteTable("allowed_viewers", {
  email: text("email").primaryKey(),
  addedAt: text("added_at").notNull(),
  addedBy: text("added_by").notNull(),
});

export const siteState = sqliteTable("site_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const viewerAccounts = sqliteTable("viewer_accounts", {
  username: text("username").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  active: integer("active").notNull().default(1),
  fiscalAccess: integer("fiscal_access").notNull().default(0),
  adjustmentAccess: integer("adjustment_access").notNull().default(0),
  toolboxAccess: integer("toolbox_access").notNull().default(0),
  crmAccess: integer("crm_access").notNull().default(0),
  crmModalitiesAccess: integer("crm_modalities_access").notNull().default(0),
  crmBranch: text("crm_branch"),
  transfersAccess: integer("transfers_access").notNull().default(1),
  orderInvoiceAccess: integer("order_invoice_access").notNull().default(0),
  xmlAccess: integer("xml_access").notNull().default(0),
  mustChangePassword: integer("must_change_password").notNull().default(1),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: text("locked_until"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  lastLoginAt: text("last_login_at"),
}, (table) => [uniqueIndex("idx_viewer_accounts_crm_branch").on(table.crmBranch)]);

export const viewerSessions = sqliteTable("viewer_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  username: text("username").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [index("idx_viewer_sessions_username").on(table.username)]);

export const fiscalSummaries = sqliteTable("fiscal_summaries", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  filial: text("filial").notNull(),
  direction: text("direction").notNull(),
  cfop: text("cfop").notNull(),
  lines: integer("lines").notNull(),
  accounting: integer("accounting").notNull(),
  icmsBase: integer("icms_base").notNull(),
  icms: integer("icms").notNull(),
  icmsExempt: integer("icms_exempt").notNull(),
  icmsOther: integer("icms_other").notNull(),
  icmsComplement: integer("icms_complement").notNull(),
  ipiBase: integer("ipi_base").notNull(),
  ipi: integer("ipi").notNull(),
}, (table) => [index("idx_fiscal_summaries_month").on(table.month)]);

export const fiscalPeriods = sqliteTable("fiscal_periods", {
  month: text("month").primaryKey(),
  filename: text("filename").notNull(),
  importedAt: text("imported_at").notNull(),
  rows: integer("rows").notNull(),
});

export const fiscalBalances = sqliteTable("fiscal_balances", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  filial: text("filial").notNull(),
  amount: integer("amount").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
}, (table) => [index("idx_fiscal_balances_month").on(table.month)]);

export const fiscalLineChunks = sqliteTable("fiscal_line_chunks", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  lineCount: integer("line_count").notNull(),
  payload: text("payload").notNull(),
}, (table) => [index("idx_fiscal_line_chunks_month").on(table.month, table.chunkIndex)]);

export const seriesRLineChunks = sqliteTable("series_r_line_chunks", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  lineCount: integer("line_count").notNull(),
  payload: text("payload").notNull(),
}, (table) => [index("idx_series_r_line_chunks_month").on(table.month, table.chunkIndex)]);

export const seriesRPeriods = sqliteTable("series_r_periods", {
  month: text("month").primaryKey(),
  filename: text("filename").notNull(),
  importedAt: text("imported_at").notNull(),
  rows: integer("rows").notNull(),
});

export const fiscalCfopReviews = sqliteTable("fiscal_cfop_reviews", {
  id: text("id").primaryKey(),
  month: text("month").notNull(),
  confirmed: integer("confirmed").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
  reviewedBy: text("reviewed_by").notNull(),
}, (table) => [index("idx_fiscal_cfop_reviews_month").on(table.month)]);

export const spedResults = sqliteTable("sped_results", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  filial: text("filial").notNull(),
  payable: integer("payable").notNull(),
  credit: integer("credit").notNull(),
  cnpj: text("cnpj").notNull(),
  filename: text("filename").notNull(),
  objectKey: text("object_key"),
  importedAt: text("imported_at").notNull(),
  importedBy: text("imported_by").notNull(),
}, (table) => [index("idx_sped_results_month").on(table.month, table.filial)]);

export const agendaPeriods = sqliteTable("agenda_periods", {
  month: text("month").primaryKey(),
  closedAt: text("closed_at").notNull(),
  closedBy: text("closed_by").notNull(),
  scspClosedAt: text("scsp_closed_at"),
  prrsClosedAt: text("prrs_closed_at"),
});

export const agendaSteps = sqliteTable("agenda_steps", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  filial: text("filial").notNull(),
  apuracaoAt: text("apuracao_at"),
  guideAt: text("guide_at"),
  financeAt: text("finance_at"),
  receiptVerifiedAt: text("receipt_verified_at"),
}, (table) => [index("idx_agenda_steps_month").on(table.month, table.filial)]);

export const agendaAttachments = sqliteTable("agenda_attachments", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  filial: text("filial").notNull(),
  kind: text("kind").notNull(),
  objectKey: text("object_key").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
  validatedAmount: integer("validated_amount"),
  amountSource: text("amount_source"),
}, (table) => [index("idx_agenda_attachments_month").on(table.month, table.filial)]);

export const transferBranches = sqliteTable("transfer_branches", {
  code: text("code").primaryKey(),
  cnpj: text("cnpj").notNull(),
  city: text("city").notNull(),
  uf: text("uf").notNull(),
  ie: text("ie").notNull(),
  active: integer("active").notNull(),
});

export const transferSettings = sqliteTable("transfer_settings", {
  key: text("key").primaryKey(),
  payload: text("payload").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const transferMonthDocs = sqliteTable("transfer_month_docs", {
  month: text("month").primaryKey(),
  payload: text("payload").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const transferExtraLineChunks = sqliteTable("transfer_extra_line_chunks", {
  key: text("key").primaryKey(),
  month: text("month").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  payload: text("payload").notNull(),
}, (table) => [index("idx_transfer_extra_month").on(table.month, table.chunkIndex)]);

export const transferCanceledDocuments = sqliteTable("transfer_canceled_documents", {
  key: text("key").primaryKey(),
  nfeKey: text("nfe_key").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const transferHistoryMonths = sqliteTable("transfer_history_months", {
  month: text("month").primaryKey(),
  payload: text("payload").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const transferHistoryImport = sqliteTable("transfer_history_import", {
  id: integer("id").primaryKey(),
  filename: text("filename").notNull(),
  importedAt: text("imported_at").notNull(),
  sourceRows: integer("source_rows").notNull(),
  transferRows: integer("transfer_rows").notNull(),
  documents: integer("documents").notNull(),
  canceledPayload: text("canceled_payload").notNull(),
});

export const nfeKeys = sqliteTable("nfe_keys", {
  key: text("key").primaryKey(),
  filial: text("filial").notNull(),
  serie: text("serie").notNull(),
  numero: text("numero").notNull(),
  chave: text("chave").notNull(),
  sourceFilename: text("source_filename").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sd2Orders = sqliteTable("sd2_orders", {
  key: text("key").primaryKey(),
  importId: text("import_id").notNull(),
  lookupKey: text("lookup_key").notNull(),
  filial: text("filial").notNull(),
  serie: text("serie").notNull(),
  numero: text("numero").notNull(),
  pedido: text("pedido").notNull(),
  sourceFilename: text("source_filename").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("idx_sd2_orders_import").on(table.importId),
  index("idx_sd2_orders_lookup").on(table.importId, table.lookupKey),
]);

export const retidosPeriods = sqliteTable("retidos_periods", {
  month: text("month").primaryKey(),
  activeImportId: text("active_import_id").notNull(),
  filename: text("filename").notNull(),
  importedAt: text("imported_at").notNull(),
  importedBy: text("imported_by").notNull(),
  sourceRows: integer("source_rows").notNull(),
  invoiceCount: integer("invoice_count").notNull(),
  inssRows: integer("inss_rows").notNull(),
  inssAmount: integer("inss_amount").notNull(),
  finalizedAt: text("finalized_at"),
  finalizedBy: text("finalized_by"),
  inssDctfAt: text("inss_dctf_at"),
  inssDctfBy: text("inss_dctf_by"),
});

export const retidosEntries = sqliteTable("retidos_entries", {
  key: text("key").primaryKey(),
  importId: text("import_id").notNull(),
  month: text("month").notNull(),
  invoiceKey: text("invoice_key").notNull(),
  filial: text("filial").notNull(),
  fornecedor: text("fornecedor").notNull(),
  loja: text("loja").notNull(),
  documento: text("documento").notNull(),
  serie: text("serie").notNull(),
  dataEmissao: text("data_emissao").notNull(),
  dataDigitacao: text("data_digitacao").notNull(),
  tributo: text("tributo").notNull(),
  codigo: text("codigo").notNull(),
  amount: integer("amount").notNull(),
  companyName: text("company_name").notNull().default(""),
  issCity: text("iss_city").notNull().default(""),
  issCompletedAt: text("iss_completed_at"),
  issIgnoredAt: text("iss_ignored_at"),
  issIgnoredBy: text("iss_ignored_by"),
}, (table) => [index("idx_retidos_entries_import").on(table.importId), index("idx_retidos_entries_invoice").on(table.importId, table.invoiceKey)]);

export const retidosGuides = sqliteTable("retidos_guides", {
  month: text("month").primaryKey(),
  objectKey: text("object_key").notNull(),
  filename: text("filename").notNull(),
  csrfAmount: integer("csrf_amount").notNull(),
  irrfAmount: integer("irrf_amount").notNull(),
  verifiedAt: text("verified_at").notNull(),
  verifiedBy: text("verified_by").notNull(),
});

export const retidosIssGuides = sqliteTable("retidos_iss_guides", {
  invoiceKey: text("invoice_key").primaryKey(),
  month: text("month").notNull(),
  objectKey: text("object_key").notNull(),
  filename: text("filename").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
}, (table) => [index("idx_retidos_iss_guides_month").on(table.month)]);

export const parcelamentos = sqliteTable("parcelamentos", {
  id: text("id").primaryKey(),
  month: text("month").notNull(),
  agency: text("agency").notNull(),
  branch: text("branch").notNull(),
  reference: text("reference").notNull(),
  installment: text("installment").notNull(),
  dueDate: text("due_date").notNull(),
  principal: integer("principal").notNull(),
  interest: integer("interest").notNull(),
  fine: integer("fine").notNull(),
  guideTotal: integer("guide_total"),
  guideTotalSource: text("guide_total_source"),
  status: text("status").notNull(),
  guideUrl: text("guide_url").notNull(),
  source: text("source").notNull().default("cadastro"),
  createdAt: text("created_at").notNull(),
  createdBy: text("created_by").notNull(),
}, (table) => [index("idx_parcelamentos_month").on(table.month)]);

export const parcelamentoMonthClosures = sqliteTable("parcelamento_month_closures", {
  month: text("month").primaryKey(),
  closedAt: text("closed_at").notNull(),
  closedBy: text("closed_by").notNull(),
  nextMonth: text("next_month").notNull(),
});

export const parcelamentoAttachments = sqliteTable("parcelamento_attachments", {
  key: text("key").primaryKey(),
  rowId: text("row_id").notNull(),
  kind: text("kind").notNull(),
  objectKey: text("object_key").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
}, (table) => [index("idx_parcelamento_attachments_row").on(table.rowId)]);

export const crmMonths = sqliteTable("crm_months", {
  month: text("month").primaryKey(),
  payload: text("payload").notNull(),
  filename: text("filename").notNull(),
  rowCount: integer("row_count").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

export const crmModalityMonths = sqliteTable("crm_modality_months", {
  month: text("month").notNull(),
  branch: text("branch").notNull(),
  payload: text("payload").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("idx_crm_modality_month_branch").on(table.month, table.branch)]);

export const crmConsiderations = sqliteTable("crm_considerations", {
  key: text("key").primaryKey(),
  username: text("username").notNull(),
  seller: text("seller").notNull(),
  fromMonth: text("from_month").notNull(),
  toMonth: text("to_month").notNull(),
  branch: text("branch").notNull(),
  sellerFilter: text("seller_filter").notNull(),
  comment: text("comment").notNull(),
  snapshot: text("snapshot").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_crm_considerations_username").on(table.username)]);

export const commercialActivities = sqliteTable("commercial_activities", {
  id: text("id").primaryKey(),
  branch: text("branch").notNull(),
  customerCode: text("customer_code").notNull(),
  customerStore: text("customer_store").notNull(),
  customerName: text("customer_name").notNull(),
  kind: text("kind").notNull(),
  channel: text("channel").notNull(),
  note: text("note").notNull(),
  nextDate: text("next_date"),
  completedAt: text("completed_at"),
  createdAt: text("created_at").notNull(),
  createdBy: text("created_by").notNull(),
}, (table) => [index("idx_commercial_activities_branch").on(table.branch, table.customerCode, table.customerStore)]);

export const receivedXmlInvoices = sqliteTable("received_xml_invoices", {
  id: text("id").primaryKey(),
  branch: text("branch").notNull(),
  recipientCnpj: text("recipient_cnpj").notNull(),
  accessKey: text("access_key").notNull(),
  supplierName: text("supplier_name"),
  supplierCnpj: text("supplier_cnpj"),
  invoiceNumber: text("invoice_number"),
  issueDate: text("issue_date"),
  amountCents: integer("amount_cents"),
  hasSummary: integer("has_summary").notNull().default(0),
  hasFullXml: integer("has_full_xml").notNull().default(0),
  canceled: integer("canceled").notNull().default(0),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
}, (table) => [
  index("idx_received_xml_branch_date").on(table.branch, table.issueDate),
  index("idx_received_xml_supplier").on(table.supplierCnpj),
  index("idx_received_xml_number").on(table.invoiceNumber),
  index("idx_received_xml_key").on(table.accessKey),
]);

export const receivedXmlFiles = sqliteTable("received_xml_files", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull(),
  branch: text("branch").notNull(),
  recipientCnpj: text("recipient_cnpj").notNull(),
  nsu: text("nsu").notNull(),
  accessKey: text("access_key").notNull(),
  kind: text("kind").notNull(),
  schema: text("schema").notNull(),
  objectKey: text("object_key").notNull(),
  receivedAt: text("received_at").notNull(),
}, (table) => [index("idx_received_xml_files_invoice").on(table.invoiceId, table.kind)]);

export const receivedXmlCursors = sqliteTable("received_xml_cursors", {
  cnpj: text("cnpj").primaryKey(),
  branch: text("branch").notNull(),
  lastNsu: text("last_nsu").notNull().default("000000000000000"),
  maxNsu: text("max_nsu").notNull().default("000000000000000"),
  lastCheckedAt: text("last_checked_at"),
  nextCheckAt: text("next_check_at"),
  lastStatus: text("last_status"),
  lastError: text("last_error"),
});

export const manualFaturas = sqliteTable("manual_faturas", {
  id: text("id").primaryKey(),
  branch: text("branch").notNull(),
  supplierCnpj: text("supplier_cnpj").notNull(),
  supplierName: text("supplier_name").notNull(),
  invoiceNumber: text("invoice_number").notNull(),
  normalizedNumber: text("normalized_number").notNull(),
  issueDate: text("issue_date").notNull(),
  dueDate: text("due_date").notNull(),
  amountCents: integer("amount_cents").notNull(),
  observation: text("observation").notNull().default(""),
  attachmentKey: text("attachment_key").notNull(),
  attachmentName: text("attachment_name").notNull(),
  attachmentType: text("attachment_type").notNull(),
  attachmentSize: integer("attachment_size").notNull(),
  createdAt: text("created_at").notNull(),
  createdBy: text("created_by").notNull(),
}, (table) => [
  index("idx_manual_faturas_branch_date").on(table.branch, table.issueDate),
  index("idx_manual_faturas_supplier").on(table.supplierCnpj),
  uniqueIndex("uniq_manual_faturas_identity").on(table.branch, table.supplierCnpj, table.normalizedNumber, table.issueDate),
]);

export const receivedXmlSyncRuns = sqliteTable("received_xml_sync_runs", {
  id: text("id").primaryKey(),
  branch: text("branch").notNull(),
  cnpj: text("cnpj").notNull(),
  requestNsu: text("request_nsu").notNull(),
  returnedNsu: text("returned_nsu"),
  maxNsu: text("max_nsu"),
  statusCode: text("status_code").notNull(),
  documentCount: integer("document_count").notNull(),
  checkedAt: text("checked_at").notNull(),
  message: text("message"),
}, (table) => [index("idx_received_xml_runs_checked").on(table.checkedAt)]);

// A distribuição nacional de NFS-e tem um NSU próprio por CNPJ; nunca usa
// os cursores ou os arquivos da distribuição de NF-e da SEFAZ.
export const receivedNfseDocuments = sqliteTable("received_nfse_documents", {
  id: text("id").primaryKey(),
  branch: text("branch").notNull(),
  recipientCnpj: text("recipient_cnpj").notNull(),
  accessKey: text("access_key").notNull(),
  supplierName: text("supplier_name"),
  supplierCnpj: text("supplier_cnpj"),
  invoiceNumber: text("invoice_number"),
  issueDate: text("issue_date"),
  amountCents: integer("amount_cents"),
  canceled: integer("canceled").notNull().default(0),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
}, (table) => [
  index("idx_received_nfse_branch_date").on(table.branch, table.issueDate),
  index("idx_received_nfse_supplier").on(table.supplierCnpj),
  index("idx_received_nfse_number").on(table.invoiceNumber),
]);

export const receivedNfseFiles = sqliteTable("received_nfse_files", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull(),
  branch: text("branch").notNull(),
  nsu: text("nsu").notNull(),
  kind: text("kind").notNull(),
  eventType: text("event_type"),
  objectKey: text("object_key").notNull(),
  receivedAt: text("received_at").notNull(),
}, (table) => [index("idx_received_nfse_files_doc").on(table.documentId, table.kind)]);

export const receivedNfseCursors = sqliteTable("received_nfse_cursors", {
  cnpj: text("cnpj").primaryKey(),
  branch: text("branch").notNull(),
  lastNsu: text("last_nsu").notNull().default("0"),
  lastCheckedAt: text("last_checked_at"),
  nextCheckAt: text("next_check_at"),
  lastStatus: text("last_status"),
  lastError: text("last_error"),
});

export const receivedNfseSyncRuns = sqliteTable("received_nfse_sync_runs", {
  id: text("id").primaryKey(),
  branch: text("branch").notNull(),
  cnpj: text("cnpj").notNull(),
  requestNsu: text("request_nsu").notNull(),
  returnedNsu: text("returned_nsu"),
  status: text("status").notNull(),
  documentCount: integer("document_count").notNull(),
  checkedAt: text("checked_at").notNull(),
  message: text("message"),
}, (table) => [index("idx_received_nfse_runs_checked").on(table.checkedAt)]);

export const pricingCompetitors = sqliteTable("pricing_competitors", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  website: text("website").notNull(),
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  region: text("region").notNull().default(""),
  segment: text("segment").notNull().default(""),
  channel: text("channel").notNull().default("varejo"),
  zipCode: text("zip_code").notNull().default(""),
  branchCodes: text("branch_codes").notNull().default("[]"),
  frequency: text("frequency").notNull().default("manual"),
  active: integer("active").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

export const pricingProductLinks = sqliteTable("pricing_product_links", {
  id: text("id").primaryKey(),
  competitorId: text("competitor_id").notNull(),
  branch: text("branch").notNull(),
  productCode: text("product_code").notNull(),
  productUrl: text("product_url").notNull(),
  classification: text("classification").notNull().default("pendente"),
  note: text("note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
}, (table) => [index("idx_pricing_links_product").on(table.branch, table.productCode)]);

export const pricingPriceObservations = sqliteTable("pricing_price_observations", {
  id: text("id").primaryKey(),
  linkId: text("link_id").notNull(),
  priceCents: integer("price_cents"),
  ourBasePriceCents: integer("our_base_price_cents"),
  currency: text("currency").notNull().default("BRL"),
  productName: text("product_name"),
  availability: text("availability"),
  status: text("status").notNull(),
  message: text("message"),
  sourceUrl: text("source_url").notNull(),
  observedAt: text("observed_at").notNull(),
}, (table) => [index("idx_pricing_observations_link_date").on(table.linkId, table.observedAt)]);

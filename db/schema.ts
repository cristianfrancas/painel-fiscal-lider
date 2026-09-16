import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const uploadedDocuments = sqliteTable("uploaded_documents", {
  key: text("key").primaryKey(),
  payload: text("payload").notNull(),
  sourceFilename: text("source_filename").notNull(),
  updatedAt: text("updated_at").notNull(),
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

export interface DocumentEntity {
  id: string        // matches e._id in Neo4j
  name: string      // display name
  dataType: string  // "String" | "Currency" | "Date" | "Person" | "Integer"
}

export interface DocumentType {
  id: string
  name: string
  mediaTypeIds: number[]
  entities: DocumentEntity[]
  custom?: boolean
}

export const DOCUMENT_TYPES: DocumentType[] = [
  {
    id: "activity_statement",
    name: "Activity Statement",
    mediaTypeIds: [6],
    entities: [
      { id: "consumer_name",           name: "Consumer Name",           dataType: "String"   },
      { id: "consumer_first_name",     name: "Consumer First Name",     dataType: "String"   },
      { id: "consumer_last_name",      name: "Consumer Last Name",      dataType: "String"   },
      { id: "account_number",          name: "Account Number",          dataType: "String"   },
      { id: "account_number_last4",    name: "Account Number Last 4",   dataType: "String"   },
      { id: "statement_closing_date",  name: "Statement Closing Date",  dataType: "Date"     },
      { id: "payment",                 name: "Payment",                 dataType: "String"   },
      { id: "payment_date",            name: "Payment Date",            dataType: "Date"     },
      { id: "payment_amount",          name: "Payment Amount",          dataType: "Currency" },
      { id: "payment_reversal_date",   name: "Payment Reversal Date",   dataType: "Date"     },
      { id: "payment_reversal_amount", name: "Payment Reversal Amount", dataType: "Currency" },
      { id: "credit_score",            name: "Credit Score",            dataType: "Integer"  },
      { id: "reversal",                name: "Reversal",                dataType: "String"   },
      { id: "purchase_summary_amount", name: "Purchase Summary Amount", dataType: "Currency" },
      { id: "purchase_activity",       name: "Purchase Activity",       dataType: "String"   },
      { id: "card_member_id",          name: "Card Member ID",          dataType: "Integer"  },
      { id: "micro_line",              name: "Micro Line",              dataType: "String"   },
      { id: "statement_splitter",      name: "Statement Splitter",      dataType: "String"   },
    ],
  },
  {
    id: "statements",
    name: "Statements",
    mediaTypeIds: [1],
    entities: [
      { id: "consumer_name",           name: "Consumer Name",           dataType: "String"   },
      { id: "consumer_first_name",     name: "Consumer First Name",     dataType: "String"   },
      { id: "consumer_last_name",      name: "Consumer Last Name",      dataType: "String"   },
      { id: "account_number",          name: "Account Number",          dataType: "String"   },
      { id: "account_number_last4",    name: "Account Number Last 4",   dataType: "String"   },
      { id: "statement_closing_date",  name: "Statement Closing Date",  dataType: "Date"     },
      { id: "payment",                 name: "Payment",                 dataType: "String"   },
      { id: "payment_date",            name: "Payment Date",            dataType: "Date"     },
      { id: "payment_amount",          name: "Payment Amount",          dataType: "Currency" },
      { id: "payment_reversal_date",   name: "Payment Reversal Date",   dataType: "Date"     },
      { id: "payment_reversal_amount", name: "Payment Reversal Amount", dataType: "Currency" },
      { id: "credit_score",            name: "Credit Score",            dataType: "Integer"  },
      { id: "reversal",                name: "Reversal",                dataType: "String"   },
      { id: "purchase_summary_amount", name: "Purchase Summary Amount", dataType: "Currency" },
      { id: "purchase_activity",       name: "Purchase Activity",       dataType: "String"   },
      { id: "card_member_id",          name: "Card Member ID",          dataType: "Integer"  },
      { id: "micro_line",              name: "Micro Line",              dataType: "String"   },
      { id: "statement_splitter",      name: "Statement Splitter",      dataType: "String"   },
    ],
  },
  {
    id: "chain_of_title",
    name: "Chain of Title",
    mediaTypeIds: [4],
    entities: [
      { id: "original_creditor",   name: "Original Creditor",   dataType: "String" },
      { id: "current_creditor",    name: "Current Creditor",    dataType: "String" },
      { id: "account_number",      name: "Account Number",      dataType: "String" },
      { id: "account_number_last4",name: "Account Number Last 4",dataType:"String" },
      { id: "ip_address",          name: "IP Address",          dataType: "String" },
      { id: "charge_off_creditor", name: "Charge Off Creditor", dataType: "String" },
    ],
  },
  {
    id: "goodbye_letter",
    name: "Goodbye Letter",
    mediaTypeIds: [-7],
    entities: [
      { id: "balance", name: "Balance", dataType: "Currency" },
    ],
  },
  {
    id: "auto_deficiency_notice",
    name: "Auto Deficiency Notice",
    mediaTypeIds: [11],
    entities: [
      { id: "account_number",  name: "Account Number",  dataType: "String"   },
      { id: "vin",             name: "VIN",             dataType: "String"   },
      { id: "post_sale_credit",name: "Post Sale Credit",dataType: "Currency" },
    ],
  },
]

export const DATA_TYPE_COLORS: Record<string, { color: string; bg: string }> = {
  String:   { color: '#2563eb', bg: '#eff6ff' },
  Currency: { color: '#16a34a', bg: '#f0fdf4' },
  Date:     { color: '#d97706', bg: '#fffbeb' },
  Integer:  { color: '#7c3aed', bg: '#f3e8ff' },
  Person:   { color: '#0891b2', bg: '#ecfeff' },
}

export function loadCustomDocumentTypes(): DocumentType[] {
  try {
    const raw = localStorage.getItem('custom_document_types')
    if (!raw) return []
    return JSON.parse(raw) as DocumentType[]
  } catch { return [] }
}

export function saveCustomDocumentType(dt: DocumentType): void {
  try {
    const existing = loadCustomDocumentTypes()
    const updated  = [...existing.filter(d => d.id !== dt.id), dt]
    localStorage.setItem('custom_document_types', JSON.stringify(updated))
  } catch { /* ignore */ }
}

export function deleteCustomDocumentType(id: string): void {
  try {
    const existing = loadCustomDocumentTypes()
    localStorage.setItem('custom_document_types',
      JSON.stringify(existing.filter(d => d.id !== id)))
  } catch { /* ignore */ }
}

export function getAllDocumentTypes(): DocumentType[] {
  return [...DOCUMENT_TYPES, ...loadCustomDocumentTypes()]
}

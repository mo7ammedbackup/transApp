export function envelope(data = [], meta = {}, schema = null) {
  return {
    status: { success: true, code: 0, message: 'Operation completed successfully' },
    meta: {
      schema,
      page_no: meta.page_no ?? 1,
      page_size: meta.page_size ?? 50,
      total_records: meta.total_records ?? (Array.isArray(data) ? data.length : 0),
      ...(meta.matched_records === undefined ? {} : { matched_records: meta.matched_records }),
      metadata: meta.metadata ?? null,
      summary: meta.summary ?? null,
    },
    data: Array.isArray(data) ? data : data == null ? [] : [data],
  };
}

export function failure(code, message, schema = null) {
  return {
    status: { success: false, code, message },
    meta: { schema, page_no: 1, page_size: 50, total_records: 0, metadata: null, summary: null },
    data: [],
  };
}

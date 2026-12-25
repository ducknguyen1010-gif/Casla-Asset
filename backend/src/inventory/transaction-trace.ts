import { recordSchema, RECORDS_PER_BATCH_MAX } from './records';
import { ApiError } from '../lib/http';

type Issue = { field: string; reason: string };

// Keep original scalar values before Zod trims them. Never copy arbitrary request
// properties, nested objects, headers or an unparseable body into the audit log.
export function transactionTrace(raw: unknown, error?: unknown, results?: { status: string }[]) {
  const input = (raw as { records?: unknown } | null)?.records;
  const rows: unknown[] = Array.isArray(input) ? input : [];
  const issues: Issue[] = [];
  const records = rows.slice(0, RECORDS_PER_BATCH_MAX).map((row, index) => {
    const values: Record<string, unknown> = {};
    if (row && typeof row === 'object') {
      for (const field of Object.keys(recordSchema.shape)) {
        if (!Object.hasOwn(row, field)) continue;
        const v = (row as Record<string, unknown>)[field];
        // Bound even adversarial multi-byte strings in a 50-row batch.
        const limit = field === 'note' ? 600 : field === 'asset_name' ? 360 : field === 'department_name' ? 240 : 128;
        values[field] = typeof v === 'string' && v.length > limit ? v.slice(0, limit) + '… [đã cắt]'
          : Array.isArray(v) ? '[mảng]' : v && typeof v === 'object' ? '[đối tượng]' : v;
      }
    }
    return { values, issues: [] as Issue[], result: results?.[index]?.status ?? 'rejected' };
  });
  if (error instanceof ApiError && error.code === 'invalid_request') {
    if (!Array.isArray(error.details)) issues.push({ field: 'body', reason: 'Nội dung gửi lên không phải JSON hợp lệ.' });
    else for (const { path, message } of error.details) {
      const match = /^records\.(\d+)(?:\.(\w+))?$/.exec(path);
      if (match) {
        records[Number(match[1])]?.issues.push({ field: match[2] ?? 'record', reason: message });
      } else issues.push({ field: path || 'body', reason: message });
    }
  }
  if (error instanceof ApiError && error.code === 'duplicate_in_batch') {
    const seen = new Map<unknown, number>();
    records.forEach(({ values, issues }, index) => {
      const first = seen.get(values.transaction_id);
      if (first === undefined) seen.set(values.transaction_id, index + 1);
      else issues.push({ field: 'transaction_id', reason: `Trùng mã giao dịch với dòng ${first}.` });
    });
  }
  if (rows.length > records.length) issues.push({ field: 'records', reason: 'Chỉ lưu 50 dòng đầu của lô vượt giới hạn.' });
  return { rows: rows.length, trace: { issues, records } };
}

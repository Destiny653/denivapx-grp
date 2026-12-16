import type { NextRequest } from 'next/server'

import { handleBulkImageDelete } from '@/lib/bulk-delete'

export async function POST(request: NextRequest) {
  return handleBulkImageDelete(request, '/v1/images/bulk/delete')
}

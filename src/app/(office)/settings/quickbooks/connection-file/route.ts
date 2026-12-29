import { getConnection } from '@/accounting/quickbooks'
import { connectionFile } from '@/adapters/accounting/quickbooks-desktop'
import { requireAuthUrl } from '@/auth/config'
import { requirePermission } from '@/auth/guard'
import { brand } from '@/config/brand'
import { db } from '@/db/client'

/** The file that introduces us to the Web Connector. Holds an address and two ids, and no password. */
export async function GET(): Promise<Response> {
  const auth = await requirePermission('settings:manage')
  if (!auth.ok) return Response.json({ error: 'Not found.' }, { status: 404 })
  const connection = await getConnection(db)
  if (connection === null || connection.passwordHash === null) return Response.json({ error: 'Not found.' }, { status: 404 })
  return new Response(connectionFile({ appName: brand.name, url: `${requireAuthUrl()}/api/quickbooks`, fileId: connection.fileId }), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="quickbooks-connection.qwc"',
      'Cache-Control': 'no-store',
    },
  })
}

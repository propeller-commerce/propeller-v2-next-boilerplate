/**
 * GET /api/spl/drawings?publicationId=<id>
 *
 * Root SPL load for a product's publication: returns `{ tree, drawing, cards, nav }`
 * — the drawing tree, the root drawing's SVG, and its part hotspots resolved to
 * Propeller products. Ports `PropellerSparepartsAjax::get_drawings`.
 *
 * Server-only: the SPL token never reaches the client. Viewer-scoped (reads the
 * auth cookie via `getServerInfra`), so responses are per-viewer and dynamic.
 */
import { NextResponse } from 'next/server';
import { errorSummary } from '@/lib/http/errorSummary';
import { assembleRoot } from '@propeller-commerce/propeller-v2-spl/server';
import { getServerInfra } from '@/lib/server';
import { isSplEnabled, getSplClient, buildSplProductResolver } from '@/lib/spl';
import { withoutCostPrices } from '@/lib/catalog/hidePrices';
import { catalogHidden } from '@/lib/catalog/priceVisibility';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!isSplEnabled()) {
    return NextResponse.json({ error: 'spl not configured' }, { status: 503 });
  }
  const publicationId = new URL(request.url).searchParams.get('publicationId');
  if (!publicationId) {
    return NextResponse.json({ error: 'publicationId is required' }, { status: 400 });
  }
  try {
    const infra = await getServerInfra();
    if (catalogHidden(infra.portalMode, infra.user)) {
      return NextResponse.json({ error: 'Sign in to see the catalog' }, { status: 401 });
    }
    // Cards are named in the language the products were resolved in.
    const result = await assembleRoot(getSplClient(), publicationId, buildSplProductResolver(infra), {
      language: infra.language,
    });
    // Hotspot products come from the SDK's category document: no cost prices to the browser.
    return NextResponse.json(withoutCostPrices(result));
  } catch (e) {
    // Generic to the client: SPL errors can carry upstream URLs and details.
    console.error('[api/spl/drawings] failed:', errorSummary(e));
    return NextResponse.json(
      { error: 'spl error' },
      { status: 500 }
    );
  }
}

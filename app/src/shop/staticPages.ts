// Public shop addresses that get their own HTML file at build time, so GitHub
// Pages answers 200 and crawlers and link previews read the right tags.
import { CATEGORIES, PRODUCTS } from './catalog.ts'

export type StaticPage = { path: string; title: string; description: string; index: boolean }

const page = (path: string, title: string, description: string, index = true): StaticPage => ({
  path,
  title: `${title} | Tee Tribe`,
  description,
  index,
})

export const SHOP_PAGES: StaticPage[] = [
  {
    path: 'shop',
    title: 'Tee Tribe | Christian, one-liner and minimalist tees',
    description:
      'Shop Tee Tribe: Christian tees, one-liners, minimalist marks and secular city shirts. UAE delivery.',
    index: true,
  },
  page('shop/c/all', 'All tees', 'Every Tee Tribe collection in one place.'),
  ...CATEGORIES.map((c) => page(`shop/c/${c.id}`, c.label, c.lede)),
  page('shop/sale', 'Sale', 'Tee Tribe tees at sale prices.'),
  ...PRODUCTS.map((p) => page(`shop/p/${p.slug}`, p.name, p.description)),
  page('shop/search', 'Search', 'Search Tee Tribe tees.', false),
  page('shop/cart', 'Your bag', 'Review your Tee Tribe bag.', false),
  page('shop/wishlist', 'Wishlist', 'Saved Tee Tribe shirts.', false),
  page('shop/order/success', 'Order confirmed', 'Thank you for your Tee Tribe order.', false),
  page('shop/order/cancel', 'Checkout cancelled', 'Checkout was cancelled.', false),
]

import type { Core } from '@strapi/strapi';

/** Content the storefront reads anonymously (lib/cms/providers/strapi.ts): public find/findOne. */
const PUBLIC_READ = ['page', 'article', 'category', 'author', 'global', 'category-banner'];

export default {
  register(/* { strapi }: { strapi: Core.Strapi } */) {},

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    // The shop uses no Strapi end users: keep public sign-up off whatever the admin settings say.
    const store = strapi.store({ type: 'plugin', name: 'users-permissions', key: 'advanced' });
    const advanced = ((await store.get()) as Record<string, unknown> | null) ?? {};
    if (advanced.allow_register !== false) await store.set({ value: { ...advanced, allow_register: false } });

    // Public read access, granted once: a fresh database serves the shop without clicking
    // through the admin (every storefront CMS read 403s without it). Once only, so an admin
    // who revokes it (a shop reading Strapi with STRAPI_API_TOKEN) keeps it revoked.
    const setup = strapi.store({ type: 'plugin', name: 'storefront', key: 'publicReadGranted' });
    if (await setup.get()) return;
    const role = await strapi.db.query('plugin::users-permissions.role').findOne({ where: { type: 'public' } });
    if (!role) return;
    const permissions = strapi.db.query('plugin::users-permissions.permission');
    for (const api of PUBLIC_READ) {
      const uid = `api::${api}.${api}` as const;
      const type = strapi.contentTypes[uid];
      if (!type) continue; // an API the shop removed
      const verbs = type.kind === 'singleType' ? ['find'] : ['find', 'findOne'];
      for (const verb of verbs) {
        const action = `${uid}.${verb}`;
        if (!(await permissions.findOne({ where: { action, role: role.id } }))) {
          await permissions.create({ data: { action, role: role.id } });
        }
      }
    }
    await setup.set({ value: true });
  },
};

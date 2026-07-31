(function initBranding() {
  const brand = window.BRAND_CONFIG || {};
  if (!brand.sidebarTitle) brand.sidebarTitle = brand.branchName || brand.appName || brand.pageTitle;

  function setMeta(name, value) {
    if (!value) return;
    let meta = document.querySelector(`meta[name="${name}"]`);
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', name);
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', value);
  }

  function applyBranding() {
    const pageTitle = brand.pageTitle || brand.appName || document.title;
    if (pageTitle) document.title = pageTitle;

    setMeta('apple-mobile-web-app-title', brand.shortName || brand.appName);
    setMeta('application-name', brand.shortName || brand.appName);
    setMeta('description', brand.description);

    document.querySelectorAll('[data-brand]').forEach(el => {
      const key = el.getAttribute('data-brand');
      if (key && brand[key]) el.textContent = brand[key];
    });

    const manifestLink = document.querySelector('link[rel="manifest"]');
    if (!manifestLink || (!brand.appName && !brand.shortName && !brand.description)) return;

    const manifest = {
      name: brand.appName || brand.pageTitle || 'App',
      short_name: brand.shortName || brand.appName || 'App',
      description: brand.description || '',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#f0f4f8',
      theme_color: '#191325',
      orientation: 'portrait-primary',
      icons: [
        { src: 'icon/big.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: 'icon/big.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: 'icon/big.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    };
    const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' });
    manifestLink.setAttribute('href', URL.createObjectURL(blob));
  }

  applyBranding();
  document.addEventListener('DOMContentLoaded', applyBranding);
  window.addEventListener('load', applyBranding);
})();

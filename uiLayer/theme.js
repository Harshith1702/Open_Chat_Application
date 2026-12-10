(() => {
  let theme;
  try { theme = localStorage.getItem('theme'); }
  catch (error) { console.warn('Browser storage is unavailable; using the system theme.', error); }
  document.documentElement.dataset.theme = ['light', 'dark'].includes(theme) ? theme : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
})();

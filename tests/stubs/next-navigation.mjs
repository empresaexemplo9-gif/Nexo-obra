// O jsdom não monta o App Router. Registre a navegação no histórico da própria janela.
const router = {
  push(href) { window.history.pushState(null, "", href); },
  replace(href) { window.history.replaceState(null, "", href); },
};

export function useRouter() { return router; }

import { execSync } from "node:child_process";
import type { NextConfig } from "next";

// Selo do build, gravado no bundle em tempo de compilação. O domínio público já serviu
// uma versão antiga enquanto o código novo estava no GitHub; este selo responde na tela
// qual commit está no ar.
function buildStamp() {
  const fromEnvironment = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA;
  if (fromEnvironment) return fromEnvironment.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "desconhecido";
  }
}

const nextConfig: NextConfig = {
  // O `next dev` acrescentava um bloco próprio ao CLAUDE.md do projeto a cada execução.
  agentRules: false,
  // O cliente libSQL carrega um pacote nativo para atender `file:`. Empacotá-lo numa
  // função serverless é onde binário nativo costuma se perder no rastreamento e derrubar
  // todas as rotas de uma vez. Mantido externo, ele é resolvido de node_modules.
  serverExternalPackages: ["@libsql/client", "libsql", "dwg2dxf-converter"],
  // `env` é embutido no bundle do servidor e do navegador durante o build.
  env: {
    PLATFORM_BUILD: buildStamp(),
    PLATFORM_BUILT_AT: new Date().toISOString(),
  },
  // Cabeçalhos de segurança em todas as respostas. Sem CSP de script por enquanto: os
  // visualizadores (PDF, DWG em WebAssembly, IFC) carregam workers e wasm, e uma política
  // escrita sem medir cada um deles quebraria a Prancheta. `frame-ancestors` já impede a
  // plataforma de ser embutida em outro site.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=()" },
      ],
    }];
  },
};

export default nextConfig;

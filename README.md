# Foto em Ordem

Aplicação desktop em Electron + TypeScript para copiar ou mover imagens para pastas `AAAA/MM`, usando a data de captura EXIF. Arquivos sem `DateTimeOriginal`, `CreateDate` ou `DateTimeDigitized` são ignorados; a data de modificação/criação do sistema nunca é usada como alternativa.

## Desenvolvimento

```sh
npm install
npm run dev
```

## Build

```sh
npm run typecheck
npm run build
```

A lista de extensões pode ser editada na tela. A leitura EXIF é feita localmente no computador; nenhuma imagem é enviada para a rede.

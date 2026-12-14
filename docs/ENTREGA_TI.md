# Entrega técnica — Painel Fiscal da Líder

Atualizado em 14/12/2026. Este documento descreve o que o repositório entrega e o que ainda precisa ser migrado para hospedar o painel na conta Cloudflare da empresa.

## Código no GitHub

- Repositório privado: [cristianfrancas/painel-fiscal-lider](https://github.com/cristianfrancas/painel-fiscal-lider), branch `main`.
- O código do painel está em `app/`, `components/`, `lib/`, `db/` e demais diretórios da raiz.
- As migrações de estrutura D1 estão em `drizzle/`. Elas criam e alteram tabelas; **não contêm os dados de produção**.
- O conector de distribuição de NF-e/NFS-e está em `integrations/nfe-distribuicao/`, inclusive sua configuração `wrangler.jsonc`.
- `.openai/hosting.json` declara os bindings `DB` (D1) e `BUCKET` (R2) para o ChatGPT Sites. Ele **não é** a configuração de implantação em uma conta Cloudflare própria.

## Fora do Git

- **D1:** exportação integral das tabelas e dos dados de produção, inclusive usuários, CRM, fiscal, parcelamentos e metadados dos XMLs. Executar uma verificação de contagem e integridade depois da importação.
- **R2:** todos os objetos, com os mesmos nomes e caminhos, inclusive XMLs, anexos, PDFs e comprovantes. Conferir objetos amostrados após a cópia.
- **Segredos e variáveis:** recriar na conta de destino sem registrá-los no repositório. O painel usa `MEUDANFE_API_KEY`, `SFT_API_BASE_URL`, `SFT_CREDENTIAL_KEY`, `XML_COLLECTOR_TOKEN` e `XML_WORKER_URL`. O conector usa seus próprios segredos, certificado mTLS e chave de assinatura. Conferir a lista efetiva em cada ambiente antes do corte.
- A `SFT_CREDENTIAL_KEY` protege as credenciais do Protheus gravadas no D1. Se a chave original não puder ser transferida por canal seguro, o usuário deverá cadastrar novamente esse acesso no painel novo; copiar apenas o registro cifrado não basta.

## Adaptações antes da publicação

1. Configurar Worker, D1, R2, bindings, rotas, domínio e agendamentos na conta Cloudflare da empresa. O build do painel usa Vinext; a configuração própria de produção deve ser criada e testada. Não publicar apenas com `.openai/hosting.json`.
2. Adaptar e testar o login. `app/chatgpt-auth.ts` depende dos cabeçalhos `oai-authenticated-user-*` e das rotas de autenticação fornecidas pelo ChatGPT Sites. Esses mecanismos não passam a existir automaticamente em um Worker próprio. Preservar as permissões atuais dos usuários durante a migração.
3. Atualizar `PANEL_URL` do conector para o novo endereço HTTPS do painel e confirmar os segredos compartilhados entre painel e conector. Não colocar valores secretos no arquivo `wrangler.jsonc`.
4. Validar a comunicação com Protheus, SEFAZ, Meu Danfe e demais integrações a partir do novo ambiente, inclusive chamadas agendadas. Conferir os certificados e suas vinculações na conta de destino.

## Ordem sugerida para o corte

1. Manter o site atual operando enquanto o novo ambiente é preparado.
2. Exportar D1 e R2, preparar autenticação e publicar uma versão de teste sem apontar o domínio de produção.
3. Importar os dados, configurar segredos por canal seguro e testar login, permissões por filial, consultas, downloads e rotinas automáticas.
4. Combinar uma janela curta de corte; interromper gravações no site antigo, copiar os dados alterados desde a primeira exportação e conferir as contagens.
5. Apontar o domínio para o novo site, atualizar `PANEL_URL` e verificar uma execução real de cada rotina crítica. Manter o ambiente antigo disponível para eventual retorno até a validação terminar.

**Atenção:** o código no GitHub, sozinho, não reproduz a base operacional. Não enviar dumps, certificados, senhas, tokens ou chaves para este repositório.

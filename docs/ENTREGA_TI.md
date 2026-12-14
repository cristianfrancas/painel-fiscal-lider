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

## Transferência dos dados

O D1 e o R2 atuais são recursos gerenciados pelo ChatGPT Sites. O convite para a conta Cloudflare da Líder e o acesso ao GitHub **não dão acesso direto a esses recursos de origem**. A ferramenta Sites disponível nesta entrega lista tabelas e lê páginas de até 25 linhas, mas não fornece um dump SQL integral nem lista/exporta objetos R2. Em 14/12/2026 há 50 tabelas D1. Não tratar uma leitura parcial por essa ferramenta como backup.

1. Obter uma exportação integral da origem: usar um recurso oficial de exportação, se disponibilizado pelo provedor, ou preparar um exportador temporário autenticado no próprio site para ler D1 e R2 com seus bindings. Registrar tabela, contagem de linhas, objeto R2, tamanho e caminho. Proteger a cópia fora do GitHub.
2. A TI cria o D1 e o bucket R2 no destino. Importar o SQL completo e copiar os objetos mantendo **exatamente** as chaves/caminhos, pois os registros do D1 apontam para esses nomes.
3. Comparar as 50 tabelas, contagens e amostras; conferir XMLs, DANFEs, faturas e anexos por tamanho e abertura. Fazer uma cópia final das alterações ocorridas depois da primeira exportação antes de apontar o domínio ao novo painel.

O comando oficial `wrangler d1 export ... --remote` exige acesso à **conta proprietária do D1 de origem**; executá-lo apenas na conta da Líder exportaria um D1 daquela conta, não o banco atual do Sites. Depois que o SQL estiver disponível, a TI pode seguir a [documentação de importação e exportação D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/). Para R2, a [cópia com rclone](https://developers.cloudflare.com/r2/examples/rclone/) é uma opção quando houver acesso autorizado aos buckets de origem e destino.

## Configuração dos segredos

| No painel novo | Tipo | Origem ou ação |
| --- | --- | --- |
| `MEUDANFE_API_KEY` | Segredo | Obter na conta MeuDanfe ou gerar nova chave. |
| `SFT_API_BASE_URL` | Variável | Copiar o endereço atual e testar acesso a partir do novo Worker. |
| `SFT_CREDENTIAL_KEY` | Segredo | Transferir o valor original por canal seguro, se houver cópia. Caso contrário, criar nova chave e cadastrar novamente o usuário/senha do Protheus no painel novo. |
| `XML_COLLECTOR_TOKEN` | Segredo | Deve corresponder ao `COLLECTOR_TOKEN` do conector. Se trocar, atualizar os dois lados juntos. |
| `XML_WORKER_URL` | Variável | Apontar para o conector HTTPS. |

Se o conector `lider-nfe-distribuicao` permanecer na mesma conta Cloudflare, manter e conferir o certificado mTLS `NFE_CERT`, os segredos `NFE_SIGNING_CERT`, `NFE_SIGNING_KEY`, `COLLECTOR_TOKEN` e, se usado, `MONITOR_TRIGGER_TOKEN`. No corte, alterar a variável `PANEL_URL` para o novo domínio e testar a comunicação antes de desligar o site antigo. Os [valores de segredos não são exibidos novamente no painel Cloudflare](https://developers.cloudflare.com/workers/configuration/secrets/); recriá-los quando não houver cópia segura. Nenhum valor de segredo deve entrar em commits, tickets ou mensagens.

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

# Pricing Intelligence — diagnóstico e entrega inicial

## Ajuste de 07/12/2026: compras externas

A API de produtos x fornecedores considera toda entrada `D1_TIPO=N` como compra, inclusive transferências. O painel agora ignora o histórico de fornecedores cujo CNPJ tem a mesma raiz dos CNPJs das filiais Líder. Entre os fornecedores externos identificados, escolhe a entrada mais recente por produto. Quando o cadastro do fornecedor não informa CNPJ/CPF válido, a entrada não vira referência de preço. A API atual não informa o CFOP junto com `lastPurchase`; uma futura revisão fiscal pode conferir também CFOP e TES na API de notas de entrada.

Data: 03/12/2026. Escopo: módulo de leitura no Painel Líder, sem alteração no Protheus.

## 1. Infraestrutura e fontes existentes

O painel usa React/Next (Vinext) em Cloudflare Workers, D1 para dados relacionais e R2 para arquivos. A conexão com o Protheus já é configurada por filial (`/rest/06/{filial}`), com Basic Auth armazenada cifrada no site. O novo módulo usa essa conexão apenas com GET. O CRM existente é alimentado por planilha e não fornece custo por produto; a SFT fornece movimentos fiscais, e não o preço comercial ou custo completo de cada produto.

APIs Protheus inspecionadas no código ADVPL recebido:

| Origem | API disponível | Dados úteis ao Pricing | Limite atual |
| --- | --- | --- | --- |
| SB1/SBM | `API_V2_PRODUCTS` | código, descrição, grupo, unidade, NCM, EAN, preço base `B1_PRV1` | não traz custo real nem marca estruturada |
| DA0/DA1 | `API_V2_PT` | tabela, preço de venda, vigência, UF, quantidade, ativo | `costPrice` da resposta é `B1_PRV1` (preço base), **não custo** |
| SB2 | `API_V2_STOCK` | saldo e disponível por armazém | não traz custo médio (`B2_CM1`) |
| SC5/SC6 | `API_V2_SO` | pedidos, itens, preços e cliente | preço pedido não equivale sempre ao realizado |
| SF2/SD2 | `API_V2_NF_OUT` | notas e itens de saída | requer tratamento de cancelamentos, devoluções e venda futura para análise histórica |
| SF1/SD1 | `API_V2_NF_IN` | notas e itens de entrada | aquisição isolada não estabelece custo médio atual |
| SA5/SD1 | `API_V2_PRDSUP` | última compra por produto, fornecedor, data e preço unitário | última compra não equivale a custo médio ou margem |
| SA1 | `API_V2_CUSTOMERS` | cliente e localização | dados pessoais exigem restrição de acesso |
| SA2 | `API_V2_SUPPLIERS` | fornecedor | não substitui custo |
| SF4 | `API_V2_TES` | TES e indicação fiscal | falta parametrização fiscal completa de preço |
| SFT | `API_V2_LFIS` | movimentação e ICMS históricos | não usar imposto histórico como alíquota futura sem validação |
| Outras | produtos x fornecedores, pedidos de compra, solicitações, estoque, movimentos, frete, veículos, motoristas | possíveis enriquecimentos futuros | variam por filial e não suprem margem real |

Não foi identificada API dedicada de SA3 com nomes de vendedores. O CRM já possui nomes, mas seu vínculo com itens/filiais e o mês comercial requer reconciliação antes de agregar rentabilidade.

## 2. O que esta entrega implementa

- Card Pricing no início, permissões individuais inicialmente desligadas para todas as contas existentes e acesso do administrador.
- Catálogo SB1 carregado na abertura, por filial, com 50 itens por página e busca opcional por código ou descrição; detalhes, preço base, tabelas DA0/DA1 e estoque SB2. As consultas não gravam no Protheus.
- Referência do preço unitário da última compra por item via `API_V2_PRDSUP`. Mostra a data e o fornecedor quando disponíveis. Triagens de atenção e possível promoção consideram apenas a diferença entre preço base e última compra, na página atual; não representam margem nem autorizam desconto.
- Cadastro persistente de concorrentes com nome, URL HTTPS, localização, segmento, canal, CEP, filiais, frequência desejada e ativação. Edição preserva o registro e o histórico.
- Espaço Smart pré-cadastrado a partir do endereço informado pelo usuário; localização e filiais relacionadas podem ser ajustadas no painel antes das comparações.
- Teste de conexão com o site público cadastrado; registra o resultado na tela sem afirmar autorização de coleta.
- Descoberta de páginas públicas no sitemap do concorrente e sugestões de equivalência por descrição e medidas. O painel exibe a sugestão, uma prévia de alguns preços publicados e permite vincular para conferência. A associação textual nunca se classifica sozinha como idêntica ou equivalente.
- Vínculo manual e permanente entre produto Líder e página pública do concorrente, com classificação da correspondência. O código é validado no Protheus.
- Pesquisa real sob comando do administrador: consulta a página vinculada, verifica `robots.txt`, lê somente JSON-LD `Product/Offer` em BRL, salva preço, ausência de preço ou erro com URL e horário. O histórico não é sobrescrito. Não há resultados simulados.
- Proteções de URL: HTTPS público, sem credenciais/porta personalizada, domínio igual ao cadastrado, DNS público verificado, redirecionamento bloqueado, timeout e tamanho de resposta limitado.

Pesquisa periódica em fila e alertas **ainda não estão ativos**. A frequência no cadastro registra a intenção; não cria cron por si só. Não apresentamos margem, custo médio nem lucro sem dados confiáveis. A descoberta por sitemap depende da publicação e da permissão de cada site; produtos sem par sugerido continuam na lista.

## 3. O que falta pedir à TI

1. **Custo efetivo por filial e produto**, com definição contábil: `B2_CM1` (custo médio), data-base, armazém, último custo de aquisição e custo de reposição, se a empresa os usar. Publicar API somente leitura ou relatório de importação. Não renomear `B1_PRV1` como custo.
2. **Preço comercial aplicável** por filial, tabela, cliente, canal, quantidade, vigência, descontos e tributos, para distinguir DA1 da venda realmente praticada.
3. **Ligação confiável de saída a produto, pedido, cliente e vendedor**, com cancelamentos/devoluções e classificação de venda futura/remessa, para faturamento e margem por dimensão. SF2/SD2 e SC5/SC6 podem cobrir parte, mas a regra precisa de amostras homologadas.
4. **Parâmetros de despesas/tributos recuperáveis** para margem de contribuição e formação de preços: frete, comissão, PIS/COFINS, ICMS-ST, DIFAL, FCP, IPI, descontos e benefícios por cenário. O Fiscal precisa aprovar a metodologia.
5. Se desejado, **SA3** (código e nome do vendedor) e marca/código do fabricante/EAN confiáveis para correspondência de mercado.

## 4. Tecnologia, capacidade e fases

Para páginas públicas com JSON-LD, `fetch` do próprio Worker é suficiente e evita serviço pago. HTML dinâmico sem dados estruturados, páginas que bloqueiam coleta, login ou CAPTCHA não são pesquisadas nesta etapa; um navegador automatizado exigiria outro executor e avaliação das regras do site. A consulta nunca deve entrar em redes privadas nem seguir redirecionamento.

Cloudflare informa, para o **plano Free** (não necessariamente o plano atual da Líder), 100 mil requisições por dia, 10 ms de CPU por requisição HTTP, 128 MB de memória e 50 subrequisições externas por chamada. Os limites reais e o consumo das outras rotinas do Painel devem ser conferidos antes de pesquisa em massa. Workers suporta Cron Triggers, mas fila, controle de taxa e agendamento de pesquisa precisam ser implementados e testados antes de ativar pesquisas diárias. Fontes: [limites dos Workers](https://developers.cloudflare.com/workers/platform/limits/) e [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

Próximo passo: cadastrar os primeiros concorrentes, conferir autorização de acesso público e vincular páginas de produtos reais. Depois validar 3–5 correspondências, preços/unidades, varejo/atacado e CEP antes de automatizar descoberta, fila e agendamento. Com custo homologado, avançar para margem e formação de preços; só depois discutir aprovação e eventual escrita no ERP.

Teste inicial da Espaço Smart: a página pública de [Montante para Drywall 48 x 0,48 x 2500 mm](https://www.espacosmart.com.br/montante-para-drywall-48-x-0-48-x-2500mm-z120-g-m%C2%B2/p) respondeu com JSON-LD `Product/Offer` em BRL. O `robots.txt` público permite páginas de produto e restringe buscas e parâmetros de campanha. O valor observado no teste foi R$ 15,68 em 03/12/2026; deve ser reconferido pelo painel antes de comparação, pois preço e disponibilidade podem mudar conforme o CEP.

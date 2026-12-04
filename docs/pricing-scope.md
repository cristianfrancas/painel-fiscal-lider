# Escopo dos produtos do Pricing

Revisão em 03/12/2026, com os grupos SBM e os 1.704 produtos inicialmente selecionados da filial 0101, além do catálogo público da Líder. Os grupos limitam a consulta à API; os itens indevidos dentro de grupos mistos são retirados antes da pesquisa, contagem, paginação, última compra e sugestões de concorrentes. Não altera cadastro ou preço no Protheus.

## Grupos incluídos

- `0001`–`0008`: placas de drywall, cimentícias, OSB e perfis de drywall/steel frame.
- `0010`–`0022`: telhas, isolamento, fixadores, fitas, massas, forros, portas, reguladores F530, acessórios, ferramentas e perfis modulares.
- `0025`–`0030`: fixadores, placas e steel frame cadastrados em grupos complementares.
- `MASS`: inclui placa cimentícia para piso/revestimento; `MTEL`: telhados e perfis de telhado.

## Grupos fora do Pricing

- Uso próprio e administrativo: `COMB`, `DESP`, `ESCR`, `FLPG`, `IMOB`, `LIMP`, `MAN`, `PES` e `SERV`.
- Insumos de fabricação e brindes: `0009` e `0024` (bobinas; amostra inclui aço em bobina e brindes).
- Fora da linha de construção a seco definida para esta análise: `0023` (solar), `MELE` (elétrica).
- Grupos mistos sem separação confiável por produto: `MER` (amostra inclui balão e acessórios de construção), `MOD` (amostra inclui banheiro modular, aspirador e peças).
- Produtos avariados com precificação especial: `0031`–`0038`.

O filtro usa uma lista positiva de códigos; um novo grupo do Protheus não entra automaticamente no Pricing. A rota de auditoria de grupos é restrita ao administrador para futuras revisões. Itens eventualmente cadastrados em um grupo misto precisam ser movidos para uma família comercial específica no Protheus ou receber uma exceção aprovada no painel.

## Itens isolados fora do escopo em grupos comerciais

Itens de consumo (`CONS.*`), serviços/projetos, produtos solares, persiana, toalha, corda de caminhoneiro, expositor, lonas, pilhas e equipamentos de proteção individual são retirados mesmo quando cadastrados em `ACESSORIOS` ou `FERRAMENTAS`. O catálogo comercial é guardado por filial durante dez minutos para permitir pesquisa e paginação com uma contagem correta. A classificação segue os dados do Protheus e pode ser revista quando houver recadastro de produtos.

# Escopo dos produtos do Pricing

Revisão em 03/12/2026, com os grupos SBM da filial 0101, amostras dos produtos da API e o catálogo público da Líder. O filtro é aplicado à consulta da API antes de paginar, pesquisar, buscar última compra e sugerir correspondência com concorrentes. Não altera cadastro ou preço no Protheus.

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

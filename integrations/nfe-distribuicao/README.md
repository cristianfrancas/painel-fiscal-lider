# Conector da distribuição NF-e

Este conector é separado do Painel Fiscal. O Painel não pode apresentar o certificado de cliente em suas chamadas de saída com a configuração atual. O conector usa o certificado A1 somente no servidor da conta de nuvem responsável pela tarefa agendada e envia as respostas reais ao endpoint protegido do Painel. Não realiza manifestação de destinatário.

## Para ativar

1. Criar uma conta Cloudflare sob controle da Líder e um Worker para este código, com cron a cada hora (`0 * * * *`). Confirmar os limites do plano gratuito antes da ativação e monitorar consumo.
2. Converter o A1 localmente, em ambiente protegido, de PFX/P12 para certificado e chave PEM; enviar ambos pelo Wrangler diretamente à conta Cloudflare como **mTLS certificate**. Remover os PEM temporários com o procedimento seguro da TI. O certificado e a senha não passam pelo chat, navegador ou repositório.
3. Vincular o certificado mTLS ao Worker como `NFE_CERT`. Definir `PANEL_URL` como a URL HTTPS pública do Painel. Criar um token aleatório longo e igual em dois segredos: `COLLECTOR_TOKEN` no Worker e `XML_COLLECTOR_TOKEN` no ambiente do Painel. Não colocar token no código.
4. Aplicar a migração `0033_young_wonder_man.sql` no banco do Painel antes da primeira sincronização. Fazer teste controlado com uma filial e conferir resposta `137` ou `138`, cursor NSU e XML gravado. Só depois ativar o cron para todas.

O conector consulta uma página por CNPJ por ciclo. O Painel controla um NSU separado por filial, evita consulta durante a espera de 65 minutos após fim de lote/rejeição 656 e registra cada consulta. Outras aplicações que consultem os mesmos CNPJs também podem interferir no limite da SEFAZ; coordenar com a TI.

Sem a configuração do certificado e dos dois segredos, a área do Painel pode ser consultada, mas não recebe dados da SEFAZ.

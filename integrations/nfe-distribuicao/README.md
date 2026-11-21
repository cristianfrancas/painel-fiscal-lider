# XML Recebidos: conector SEFAZ

O Painel Fiscal recebe documentos reais do NFeDistribuicaoDFe por este Worker separado. O certificado A1 fica no cofre de certificados mTLS da conta Cloudflare da Líder; a senha do PFX não é armazenada no Painel, no Worker ou no repositório. A Ciência da Operação é transmitida apenas quando o administrador a confirma para uma ou até 20 NF-e, e somente depois de instalar a chave de assinatura como segredo separado no Worker. Não há manifestação automática do destinatário nem escrituração no Protheus.

Para ativar a Ciência, executar `install-signing-key.ps1` neste computador com o caminho do mesmo A1 da Líder. A senha é pedida em janela local e não é salva; a chave privada e o certificado público são enviados diretamente aos segredos `NFE_SIGNING_KEY` e `NFE_SIGNING_CERT` do Worker. O certificado mTLS, isoladamente, não expõe a chave para assinar o evento XML. O evento 210210 é enviado ao `NFeRecepcaoEvento4`, e somente `cStat=135` com protocolo é exibido como Ciência registrada. Depois, a distribuição por NSU traz o XML completo quando a SEFAZ o disponibilizar. O usuário ainda deve fazer manifestação conclusiva no prazo aplicável.

## Configuração atual

- Worker `lider-nfe-distribuicao`, com agendamento `45 * * * *` (horário UTC).
- `wrangler.jsonc` vincula o certificado como `NFE_CERT` e aponta para o Painel por HTTPS.
- O segredo `COLLECTOR_TOKEN` do Worker corresponde ao segredo `XML_COLLECTOR_TOKEN` do Painel. Ambos são guardados nas respectivas plataformas, fora do código.
- O certificado A1 instalado vence em 12/11/2027. Planeje a renovação antes dessa data.
- A migração `0033_young_wonder_man.sql` já foi aplicada. O Painel guarda um NSU por CNPJ, as consultas e os XML recebidos.

Cada execução consulta uma página por filial apta. As consultas automáticas e manuais usam um bloqueio por CNPJ para evitar chamadas simultâneas. Quando a SEFAZ informa fim do lote ou consumo indevido, o Painel impede nova consulta dessa filial por 65 minutos. O NSU solicitado e o último NSU informado pela SEFAZ aparecem no histórico do código 656. O cursor local não avança automaticamente nessa rejeição para não pular documentos. Quando a SEFAZ informar um NSU mais recente, o administrador pode escolher explicitamente "Retomar do NSU da SEFAZ". A ação registra no histórico o intervalo que pode faltar no Painel e conserva o tempo de espera. Se outro sistema consultar o mesmo CNPJ com um cursor independente, as consultas devem ser coordenadas, pois a SEFAZ pode continuar retornando 656. O início com NSU zero recupera apenas o período disponibilizado pela SEFAZ, normalmente os últimos três meses. XML completo depende da disponibilidade para o destinatário; a versão inicial não manifesta notas para obtê-lo.

## Renovar o certificado

Use `upload-certificate.ps1` localmente com o caminho do novo PFX. A senha é digitada na janela local, e os arquivos PEM temporários são apagados após o envio. Depois, substitua o `certificate_id` em `wrangler.jsonc` pelo novo ID retornado por `pnpm exec wrangler mtls-certificate list` e publique o Worker com `pnpm exec wrangler deploy --config integrations/nfe-distribuicao/wrangler.jsonc` a partir da raiz do site. Nunca coloque PFX, senha ou PEM no repositório.

## Diagnóstico

Consulte `received_xml_sync_runs` e `received_xml_cursors` no banco do Painel para conferir status, NSU e data da última consulta. Cada chamada nova registra uma linha `AUDIT_START` antes de acessar a SEFAZ. A mesma linha passa a `AUDIT_REPLY` quando a resposta chega, `AUDIT_SAVED` após a gravação ou `AUDIT_ERROR` em caso de falha. Essas linhas não aparecem no histórico comum da tela, mas permitem separar consultas de outros sistemas de respostas que o próprio conector recebeu e não conseguiu salvar. A auditoria guarda apenas horário, filial, status HTTP/SEFAZ e NSUs; não guarda XML, certificado ou segredo. Para falhas no Worker, use `pnpm exec wrangler tail lider-nfe-distribuicao --format pretty`. O Worker também aceita `POST /manual-sync` com o segredo `COLLECTOR_TOKEN` em `Authorization: Bearer`, chamado exclusivamente pelo servidor do Painel. Configure a variável `XML_WORKER_URL` do Painel com o endereço HTTPS do Worker para habilitar o botão manual no site.

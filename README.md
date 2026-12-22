# Emissor de NFS-e Nacional

Emissor de NFS-e que fala direto com a API do Sistema Nacional NFS-e, sem intermediários e sem custo por nota. Ele roda
na sua conta da Cloudflare ou num [servidor próprio](#servidor-próprio) (Windows ou Linux, sem Docker): o seu sistema envia os dados da venda e recebe a nota autorizada, com o XML, o PDF e links
prontos para mandar ao cliente.

Ele foi feito para empresas do Simples Nacional (ME, EPP e MEI) que prestam serviços no próprio município, e já emite
notas em produção para uma ME/EPP. Empresas fora do Simples ainda não são atendidas: veja
[para quem serve](#para-quem-serve).

## O que ele faz

- Emite a NFS-e e devolve o número, a chave de acesso e o XML autorizado.
- Nunca emite duas notas para a mesma venda: você escolhe o `id`, e repetir o pedido devolve a mesma nota.
- Se a resposta do governo se perder, ele confere se a nota foi emitida antes de enviar de novo.
- Cancela notas.
- Substitui uma nota emitida por outra corrigida; o governo cancela a antiga.
- Gera o PDF (DANFSe): usa o do governo quando o serviço dele responde; se não, gera um a partir do XML autorizado,
  com QR code para a consulta pública.
- Cria links assinados do PDF e do XML, que podem ir no e-mail do cliente.

Os testes validam os documentos contra os XSDs oficiais e conferem as assinaturas com o `xmlsec1`.

## Para quem serve

| Sua empresa | Funciona? | Em quais municípios |
|---|---|---|
| ME ou EPP do Simples Nacional | Sim. Já emite em produção. | Em todos os que têm o convênio ativo: 5.545 de 5.571, em 10/11/2026. |
| MEI | Sim, pelas regras oficiais. Ainda não foi testado em produção. | Em todos. |
| Fora do Simples (Lucro Presumido ou Lucro Real) | Ainda não. | — |

O emissor cobre o caso mais comum: serviço prestado no município da empresa, tributado pelo ISSQN e sem retenção. Veja
as [limitações](#limitações).

### Perguntas frequentes

**Funciona para MEI?** Sim, pelas regras oficiais. O MEI emite pelo Emissor Nacional desde 1º/9/2023, em qualquer
município, e a DPS que o emissor monta para ele segue essas regras. Dois avisos: pela API, o MEI precisa de um
certificado e-CNPJ A1, e esse caso ainda não foi testado em produção.

**É só para o Simples Nacional?** Hoje, sim: ME, EPP e MEI. Para empresas fora do Simples, a nota seria recusada,
porque esse regime informa os tributos aproximados em outro formato. Além disso, essas empresas já são obrigadas a
destacar o IBS e a CBS, o que o emissor não faz.

**Funciona no meu município?** Para ME/EPP do Simples, em todo município com o convênio ativo; em 10/11/2026, só 26
não estavam. Para MEI, em todos. Para confirmar, veja
[como conferir o seu município](docs/municipios.md#como-conferir-o-seu-município).

**A prefeitura tem sistema próprio de NFS-e. Funciona mesmo assim?** Sim, para MEI e para ME/EPP com o ISS apurado pelo
Simples. Desde 1º/11/2026, a Resolução CGSN nº 191/2026 obriga a ME e a EPP do Simples Nacional a emitir pelo Emissor
Nacional, e a prefeitura não autoriza mais essas notas no sistema dela. Como a regra é nova, este emissor ainda não foi
confirmado em produção num município assim.

**Quais serviços posso emitir?** Os tributados no município do prestador: 272 dos 337 códigos nacionais. Outros 31
funcionam quando o serviço é prestado no seu município. Obras, eventos e fornecimento de mão de obra não funcionam.

**E a reforma tributária (IBS e CBS)?** O emissor monta o grupo `IBSCBS` da DPS com os códigos que você configurar
(veja `IBSCBS_*` em [Configure os dados do emissor](#1-configure-os-dados-do-emissor)). Para os optantes pelo Simples
Nacional, a obrigatoriedade começa em 1º/1/2027. Os campos novos da NT 009 (`regApIBSCBSSN` e `cAtvSN`) ainda não
são enviados.

A [documentação](docs/README.md) explica cada resposta, com as regras por município e as fontes oficiais.

## Quanto custa

| Item | Custo |
|---|---|
| Emissão | Nada: a API do governo é gratuita. |
| Cloudflare | Plano Workers Paid, de US$ 5 por mês, que inclui uma cota de uso de containers. No tipo `lite`, a cota cobre cerca de 100 horas de container ligado por mês, e o container desliga depois de 10 minutos sem uso. Veja os [preços atuais](https://developers.cloudflare.com/containers/pricing/). |
| Certificado digital A1 (e-CNPJ) | Você compra de uma autoridade certificadora e renova todo ano. Se já emite notas, provavelmente já tem um. |

## Como funciona

```mermaid
flowchart LR
    sistema["Seu sistema"] -->|"POST /v1/notas"| worker["Worker: API e banco D1"]
    worker -->|"DPS em XML"| container["Container: assina e envia"]
    container -->|"mTLS com o certificado A1"| governo["Sistema Nacional NFS-e"]
```

- O **Worker** (`src/`) recebe as chamadas, guarda as notas num banco D1 e monta os documentos (`src/dps.ts`).
- O **container** (`container/`) assina os documentos (XMLDSig, RSA-SHA256) e fala com o governo usando o
  certificado. Ele existe porque os servidores do governo só pedem o certificado do cliente depois que a conexão já
  está aberta (renegociação TLS), e o `fetch` dos Workers não faz isso.
- O número da DPS vem de um contador no D1 e nunca se repete. Se um número já tiver sido usado fora daqui (no portal do
  governo, por exemplo), o emissor passa para o próximo.

## Antes de começar

Você vai precisar de:

1. **Empresa do Simples Nacional (ME, EPP ou MEI)**, num município com o convênio ativo no Sistema Nacional NFS-e. Para
   MEI, vale qualquer município. Veja [para quem serve](#para-quem-serve).
2. **Certificado A1 (e-CNPJ) do prestador**: o arquivo `.pfx` e a senha.
3. **Dados do seu contador**: a situação no Simples Nacional, a alíquota nominal da faixa do Simples (para ME/EPP), o
   código de tributação nacional do serviço e, se ele pedir, o código NBS.
4. **Conta na Cloudflare** no plano Workers Paid.
5. **Node.js 22.12 ou mais recente**, o **pnpm** (rode `corepack enable`) e o **Docker** aberto, porque o deploy monta a
   imagem do container na sua máquina.

## Instalação

```sh
git clone https://github.com/gabrielbuzziv/emissor-nfse-nacional.git
cd emissor-nfse-nacional
pnpm install
pnpm wrangler login
```

### 1. Configure os dados do emissor

Preencha os `vars` do `wrangler.jsonc`:

| Variável | O que é |
|---|---|
| `NFSE_ENVIRONMENT` | `restricted` (produção restrita, o ambiente de testes do governo) ou `production` (notas de verdade). Comece com `restricted`. |
| `ISSUER_CNPJ` | O CNPJ do prestador. |
| `ISSUER_CITY_CODE` | O código IBGE do município do CNPJ, com 7 dígitos ([consulte no IBGE](https://www.ibge.gov.br/explica/codigos-dos-municipios.php)). |
| `ISSUER_MUNICIPAL_SUBSCRIPTION` | A inscrição municipal. Deixe vazio, a menos que o município tenha cadastrado a empresa no Cadastro Nacional de Contribuintes (CNC). Com esse cadastro, ela é obrigatória (erro E0116); sem ele, a nota é recusada com o erro E0120. |
| `ISSUER_SIMPLES_OPTION` | A situação no Simples Nacional: `2` = MEI; `3` = ME/EPP. O valor `1` (não optante) é aceito, mas o emissor ainda não atende empresas fora do Simples. |
| `ISSUER_SIMPLES_APURATION` | Só para ME/EPP. `1` = tributos federais e municipal apurados pelo Simples Nacional, o caso mais comum. As outras opções estão no `wrangler.jsonc`. |
| `ISSUER_SIMPLES_TOTAL_TAX_PERCENT` | Só para ME/EPP. A alíquota nominal da faixa do Simples em que a empresa está, que sai na nota como valor aproximado dos tributos (Lei 12.741/2012). Use ponto e 2 casas decimais, por exemplo `6.00`. |
| `DPS_SERIES` | A série das DPS, de 1 a 49999, a faixa que o governo reserva à API. O padrão é `1`. |
| `IBSCBS_OPERATION_CODE` | O código indicador da operação do IBS e da CBS (`cIndOp`), com 6 dígitos. |
| `IBSCBS_CST` | O Código de Situação Tributária do IBS e da CBS (`CST`), com 3 dígitos. |
| `IBSCBS_CLASS_CODE` | O Código de Classificação Tributária do IBS e da CBS (`cClassTrib`), com 6 dígitos. |

Os três códigos `IBSCBS_*` vêm das tabelas oficiais da reforma tributária e dependem do serviço e da empresa: peça-os
ao seu contador. Preencha os três ou nenhum. Com eles, toda nota leva o grupo `IBSCBS`, obrigatório para o Simples
Nacional a partir de 1º/1/2027; sem eles, o `/health` mostra um aviso em `warnings`. A DPS declara só a
classificação: o governo calcula as alíquotas e os valores e os devolve na NFS-e.

Por padrão, a API fica em `https://emissor-nfse.<seu-subdominio>.workers.dev`. Para usar um domínio próprio, siga o
comentário de `routes` no `wrangler.jsonc`.

### 2. Faça o deploy e crie as tabelas

```sh
pnpm run deploy
pnpm run migrate
```

O primeiro deploy cria o banco D1 `emissor-nfse`, e o `migrate` cria as tabelas.

### 3. Envie o certificado e crie o token

```sh
pnpm run certificate caminho/do/certificado.pfx
```

O script pede a senha e confere se o certificado abre, se está na validade e se é do CNPJ configurado. Depois, envia
tudo como secrets do Worker. Ele também aceita os arquivos `.pfx` mais antigos (RC2/3DES), comuns em certificados A1.

Gere um token para os seus sistemas chamarem a API e salve-o como secret (cole o token quando o Wrangler pedir):

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
pnpm wrangler secret put API_TOKEN
```

Guarde o token num lugar seguro: ele protege a API e também assina os links públicos das notas. Trocar o token
invalida os links já enviados.

### 4. Confira a instalação

```sh
curl -H "Authorization: Bearer $API_TOKEN" "https://emissor-nfse.<seu-subdominio>.workers.dev/health?deep=1"
```

Com tudo certo, a resposta traz `"ok": true`, a validade do certificado em `container.certNotAfter` e os parâmetros do
município em `cityAgreement`. Se faltar alguma variável, ela aparece em `config`.

O `"ok": true` diz que o governo aceitou o certificado e respondeu sobre o município. Para saber se a prefeitura usa os
emissores nacionais ou um sistema próprio, veja
[como conferir o seu município](docs/municipios.md#como-conferir-o-seu-município).

### 5. Teste e vá para a produção

Com `NFSE_ENVIRONMENT` em `restricted`, as notas vão para a produção restrita e não têm valor fiscal. Troque o
`serviceCode` pelo código do seu serviço:

```sh
curl -X POST "https://emissor-nfse.<seu-subdominio>.workers.dev/v1/notas" \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "content-type: application/json" \
  -d '{"id":"teste-1","serviceCode":"080201","description":"Nota de teste","valueCents":100}'
```

A produção restrita não tem todos os municípios. Se o seu não estiver lá (o `/health?deep=1` mostra), não dá para
testar a emissão antes da produção.

Para emitir notas de verdade:

1. Apague as notas de teste e zere a numeração. Os testes ficam no mesmo banco, e um `id` usado no teste devolveria a
   nota de teste. Faça isso só agora, nunca depois de ir para a produção:
   ```sh
   pnpm wrangler d1 execute emissor-nfse --remote --command "DELETE FROM notas; DELETE FROM counters;"
   ```
2. Mude `NFSE_ENVIRONMENT` para `production` e rode `pnpm run deploy`.
3. Rode o `/health?deep=1` de novo.
4. Emita a primeira nota de uma venda real e confira os dados na consulta pública (o link `links.lookup` da resposta)
   antes de ligar a emissão automática.

## Servidor próprio

Em vez da Cloudflare, o emissor pode rodar num servidor seu, Windows ou Linux, sem Docker e sem etapa de build. Um
processo Node (`src/node/main.ts`) serve a mesma API, guarda as notas num arquivo SQLite e sobe o `container/server.mjs`
como processo filho, que assina e fala com o governo e só escuta em `127.0.0.1`.

```mermaid
flowchart LR
    sistema["Seu sistema"] -->|"POST /v1/notas"| api["Node: API e SQLite"]
    api -->|"127.0.0.1"| gov["Processo filho: assina e envia"]
    gov -->|"mTLS com o certificado A1"| governo["Sistema Nacional NFS-e"]
```

### Requisitos

- **Node.js 22.13 ou mais recente** (recomendado o 24 LTS) e o **pnpm** (`corepack enable`).
- O **`openssl`** no PATH, que lê o certificado. No Linux ele já vem; no Windows, vem com o Git for Windows
  (`C:\Program Files\Git\usr\bin`) ou com uma instalação do OpenSSL.
- Saída para a internet até `sefin.nfse.gov.br` e `adn.nfse.gov.br` (e os de `producaorestrita`, para testes), porta 443.

### Instalação

```sh
git clone <o seu repositório> emissor-nfse
cd emissor-nfse
pnpm install --prod
cp .env.example .env
```

Preencha o `.env`: os mesmos dados do emissor da [tabela de configuração](#1-configure-os-dados-do-emissor), o
`API_TOKEN`, o caminho do certificado (`NFSE_CERT_PATH`) e a senha (`CERT_PASSWORD`). Deixe o `.pfx` fora da pasta do
projeto, com acesso só para o usuário que roda o serviço. Depois:

```sh
pnpm start
```

Na primeira vez, ele cria o banco em `data/emissor-nfse.db`. Com a configuração incompleta ou sem `API_TOKEN`, ele não
sobe e diz o que falta. Confira com `GET /health?deep=1` (veja [Confira a instalação](#4-confira-a-instalação)), em
`http://127.0.0.1:8787`.

### Com Docker

Se o servidor já tem Docker, o `compose.yaml` sobe tudo num container, sem instalar Node nem pnpm:

```sh
git clone <o seu repositório> emissor-nfse
cd emissor-nfse
cp .env.example .env            # preencha; o certificado vai em NFSE_CERT_FILE
cp /caminho/do/certificado.pfx certificado.pfx
sudo chown 1000 certificado.pfx && chmod 400 certificado.pfx
docker compose up -d --build
docker compose logs -f
```

O processo roda como usuário sem privilégios (`node`, uid 1000), que precisa conseguir ler o `.pfx`. O banco fica no
volume `emissor-nfse_dados`, que sobrevive a `docker compose down` e a novas versões da imagem; `docker compose down -v`
**apaga** o banco. O container volta sozinho depois de uma queda ou de um reboot (`restart: unless-stopped`).

- **Backup**: `docker compose exec emissor-nfse node -e "new (require('node:sqlite').DatabaseSync)('/data/emissor-nfse.db').exec(\"VACUUM INTO '/data/backup.db'\")"`
  e depois `docker compose cp emissor-nfse:/data/backup.db ./backup-$(date +%F).db`.
- **Nova versão**: `git pull` e `docker compose up -d --build`.
- **Novo certificado**: troque o arquivo e a senha no `.env` e rode `docker compose up -d --force-recreate`.

### Acesso pela rede

Por padrão, a API só aceita chamadas da própria máquina (`HOST=127.0.0.1`). Se o seu sistema roda em outra máquina,
use `HOST=0.0.0.0` e coloque na frente um proxy com HTTPS (IIS, nginx ou Caddy), porque o token viaja no cabeçalho.
Preencha `NFSE_PUBLIC_URL` com o endereço que os clientes usam, para os links do PDF e do XML saírem certos.

### Como serviço

**Linux (systemd)**: crie `/etc/systemd/system/emissor-nfse.service` (troque o usuário e a pasta):

```ini
[Unit]
Description=Emissor de NFS-e
After=network-online.target
Wants=network-online.target

[Service]
User=nfse
WorkingDirectory=/opt/emissor-nfse
ExecStart=/usr/bin/env pnpm start
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

E ative com `sudo systemctl enable --now emissor-nfse`. Os logs ficam em `journalctl -u emissor-nfse`.

**Windows**: com o [NSSM](https://nssm.cc/), num PowerShell como administrador (troque a pasta):

```powershell
nssm install EmissorNFSe (Get-Command node).Source "--env-file-if-exists=.env --experimental-strip-types --disable-warning=ExperimentalWarning src/node/main.ts"
nssm set EmissorNFSe AppDirectory C:\emissor-nfse
nssm set EmissorNFSe AppStdout C:\emissor-nfse\data\emissor.log
nssm set EmissorNFSe AppStderr C:\emissor-nfse\data\emissor.log
nssm start EmissorNFSe
```

Se o `openssl` não estiver no PATH do sistema, acrescente a pasta dele com
`nssm set EmissorNFSe AppEnvironmentExtra PATH=C:\Program Files\Git\usr\bin;%PATH%`.

### Backup

O arquivo `data/emissor-nfse.db` guarda as notas e a numeração da DPS: perder o arquivo faz o emissor recomeçar a
numeração (ele pula os números já usados, mas perde o histórico). Faça cópias diárias para outro lugar. Não copie só o
`.db` com o serviço rodando: as gravações recentes ficam no arquivo `-wal` ao lado. Este comando gera uma cópia
consistente, mesmo com o serviço no ar:

```sh
node -e "new (require('node:sqlite').DatabaseSync)('data/emissor-nfse.db').exec(\"VACUUM INTO 'backup-' || strftime('%Y%m%d') || '.db'\")"
```

### Certificado e atualizações

- **Novo certificado**: troque o arquivo (ou o `NFSE_CERT_PATH`) e a senha no `.env` e reinicie o serviço.
- **Nova versão do emissor**: `git pull`, `pnpm install --prod` e reinicie. As migrações do banco rodam sozinhas na
  partida.

## Deploy pelo GitHub Actions

Sem Docker na sua máquina, o deploy pode rodar no GitHub: o workflow `deploy` (`.github/workflows/deploy.yml`) monta a
imagem do container, publica o Worker, cria as tabelas e, se você pedir, envia o certificado. Ele só roda quando você
manda.

### 1. Crie o token da Cloudflare

No painel da Cloudflare, em **My Profile → API Tokens → Create Token**, parta do modelo **Edit Cloudflare Workers** e
acrescente as permissões de conta **D1: Edit** e **Containers: Edit**. Anote também o **Account ID** (aparece na página
inicial da conta, em Workers & Pages).

### 2. Cadastre os secrets e as variáveis no GitHub

Em **Settings → Secrets and variables → Actions**, ou com o `gh` na pasta do repositório. O `gh secret set` pede o
valor sem mostrá-lo na tela.

Num repositório público, os logs das execuções também são públicos. Por isso, o que identifica a empresa ou dá acesso
vai em **secrets**, que o GitHub esconde nos logs. As **variáveis** aparecem no log do deploy.

| Secret | O que é |
|---|---|
| `CLOUDFLARE_API_TOKEN` | O token do passo 1. |
| `CLOUDFLARE_ACCOUNT_ID` | O Account ID da Cloudflare. |
| `NFSE_ISSUER_CNPJ` | O CNPJ do prestador, só os dígitos. |
| `NFSE_ISSUER_MUNICIPAL_SUBSCRIPTION` | A inscrição municipal, só se a empresa estiver no CNC (veja a tabela de configuração). |
| `NFSE_API_TOKEN` | O token que os seus sistemas usam para chamar a API (veja o passo 3 da instalação para gerar um). |
| `NFSE_CERT_PFX_B64` | O arquivo `.pfx` em base64. Só para enviar o certificado. |
| `NFSE_CERT_PASSWORD` | A senha do certificado. Só para enviar o certificado. |

| Variável | Vira |
|---|---|
| `NFSE_ENVIRONMENT` | `NFSE_ENVIRONMENT`. Sem ela, vale `restricted`. |
| `NFSE_ISSUER_CITY_CODE` | `ISSUER_CITY_CODE` |
| `NFSE_ISSUER_SIMPLES_OPTION` | `ISSUER_SIMPLES_OPTION` |
| `NFSE_ISSUER_SIMPLES_APURATION` | `ISSUER_SIMPLES_APURATION` (sem ela, vale `1`) |
| `NFSE_ISSUER_SIMPLES_TOTAL_TAX_PERCENT` | `ISSUER_SIMPLES_TOTAL_TAX_PERCENT` |
| `NFSE_DPS_SERIES` | `DPS_SERIES` (sem ela, vale `1`) |
| `NFSE_IBSCBS_OPERATION_CODE`, `NFSE_IBSCBS_CST`, `NFSE_IBSCBS_CLASS_CODE` | Os códigos `IBSCBS_*` |

No Windows, o certificado vai assim (troque o caminho), e a senha o `gh` pede em seguida:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\caminho\certificado.pfx')) | gh secret set NFSE_CERT_PFX_B64
gh secret set NFSE_CERT_PASSWORD
```

As variáveis vão com `gh variable set`, por exemplo `gh variable set NFSE_ISSUER_CITY_CODE --body 3550308`.

### 3. Rode o deploy

Em **Actions → deploy → Run workflow**. Na primeira vez, marque **Enviar também o certificado A1**; depois, só ao
trocar o certificado. Enviado o certificado, você pode apagar os secrets `NFSE_CERT_PFX_B64` e `NFSE_CERT_PASSWORD` do
GitHub: ele fica guardado nos secrets do Worker.

O log do passo **Deploy** mostra o endereço da API (`https://emissor-nfse.<seu-subdominio>.workers.dev`). A partir daí,
siga em [Confira a instalação](#4-confira-a-instalação).

## API

Todas as rotas pedem o cabeçalho `Authorization: Bearer <API_TOKEN>`, menos os links públicos das notas.

| Rota | O que faz |
|---|---|
| `POST /v1/notas` | Emite uma nota. Repetir o pedido com o mesmo `id` devolve a mesma nota. |
| `GET /v1/notas/:id` | Mostra a nota; com `?xml=1`, inclui o XML da NFS-e. |
| `GET /v1/notas/:id/pdf` | Devolve o PDF da nota (DANFSe). |
| `POST /v1/notas/:id/cancel` | Cancela a nota. |
| `GET /v1/notas` | Lista as notas, das mais recentes para as mais antigas. |
| `GET /health` | Confere a configuração, o container e a validade do certificado; com `?deep=1`, também consulta o município no governo. |

### Emitir

```json
POST /v1/notas
{
  "id": "pedido-1001",
  "competence": "2026-11-10",
  "taker": { "taxId": "123.456.789-09", "name": "Maria Silva", "email": "maria@example.com" },
  "serviceCode": "080201",
  "nbsCode": "122051900",
  "description": "Curso online de fotografia",
  "valueCents": 9700
}
```

| Campo | O que é |
|---|---|
| `id` | Obrigatório. O identificador da venda no seu sistema, com até 200 caracteres. É ele que impede notas duplicadas. |
| `competence` | A data da prestação do serviço (`AAAA-MM-DD`), que não pode ser posterior à emissão. Se ficar de fora, vale a data de hoje em Brasília. |
| `taker` | O tomador: `taxId` (CPF ou CNPJ, com ou sem pontuação; CNPJ com letras só no leiaute 1.02, hoje apenas em produção restrita), `name` e, se quiser, `address`, `phone` e `email`. Para um tomador no exterior, troque `taxId` por `abroad` (veja [Exportação de serviço](#exportação-de-serviço)). Sem `taker`, a nota sai sem tomador identificado. |
| `taker.address` | O endereço do tomador no Brasil: `postalCode` (CEP), `cityCode` (código IBGE do município, 7 dígitos), `street`, `number`, `district` (bairro) e, se quiser, `complement`. Com IBS e CBS devidos no domicílio do tomador, como no indicador de operação `100301` (a maioria dos serviços), o governo exige o tomador com CPF ou CNPJ e esse endereço (rejeições E0187 e E0239). |
| `serviceCode` | Obrigatório. O código de tributação nacional, com 6 dígitos (`080201` é o item 08.02.01). |
| `nbsCode` | O código NBS, com 9 dígitos. Obrigatório com IBS e CBS (rejeição E0322): sem ele, a API responde 400 antes de reservar um número. O Anexo VIII da NT 009 lista os códigos NBS de cada item da LC 116. |
| `description` | Obrigatório. A descrição do serviço, com até 2.000 caracteres. |
| `valueCents` | Obrigatório. O valor do serviço em centavos (`9700` é R$ 97,00). |
| `export` | Só para exportação de serviço. Veja abaixo. |
| `replaces` | Só para substituir uma nota. Veja [Substituir](#substituir). |
| `ibsCbs` | Os códigos do IBS e da CBS desta nota, quando forem diferentes dos `IBSCBS_*`: `operationCode`, `cst` e `classCode`, cada um opcional, e `personalUse` (`true` ou `false`) para indicar operação de uso ou consumo pessoal (`indFinal`). O que vier aqui vale sobre a configuração; se faltar algum código nos dois, a resposta é **400**. |

A resposta é a nota, e o código HTTP diz o que aconteceu:

- **200**: emitida (`status: "issued"`). A nota traz `nfseNumber`, `accessKey` e `links`: o `pdf` e o `xml`, que são
  links públicos assinados, e o `lookup`, a consulta pública do governo.
- **422**: recusada (`status: "rejected"`), com os erros do governo em `errors`. Corrija o pedido e envie de novo com o
  mesmo `id`; o número da DPS é reaproveitado.
- **202**: o governo não respondeu (`status: "unknown"` ou `"pending"`). Envie o mesmo pedido mais tarde: antes de
  reenviar, o emissor confere se o governo chegou a emitir a nota.
- **400**: pedido inválido; o campo `error` diz o que corrigir.

### Exportação de serviço

Para um cliente no exterior, a nota sai como exportação de serviço, sem ISSQN (`tribISSQN` igual a `3`), com o país
onde o resultado do serviço acontece e o grupo de comércio exterior (`comExt`):

```json
POST /v1/notas
{
  "id": "invoice-2001",
  "taker": {
    "name": "Acme Inc.",
    "email": "billing@acme.example",
    "abroad": {
      "nif": "12-3456789",
      "address": { "country": "US", "postalCode": "94105", "city": "San Francisco", "region": "CA", "street": "Market St", "number": "1" }
    }
  },
  "serviceCode": "010101",
  "nbsCode": "115022000",
  "description": "Desenvolvimento de software sob encomenda",
  "valueCents": 1000000,
  "export": { "resultCountry": "US", "currency": "220", "foreignValueCents": 180000 }
}
```

| Campo | O que é |
|---|---|
| `taker.abroad.nif` | O número de identificação fiscal do tomador no país dele. |
| `taker.abroad.noNifReason` | No lugar do `nif`, quando o tomador não tem: `1` (dispensado) ou `2` (não exigido). |
| `taker.abroad.address` | Obrigatório com `nif`; sem NIF, pode ficar de fora. `country` (código ISO de 2 letras, nunca `BR`), `postalCode`, `city`, `region` (estado ou província), `street`, `number` e, se quiser, `complement` e `district` (bairro; se ficar de fora, vale a cidade). |
| `export.resultCountry` | Obrigatório. O país onde o resultado do serviço acontece, em código ISO de 2 letras. |
| `export.currency` | Obrigatório. O código da moeda na tabela do Banco Central: `220` dólar, `978` euro, `540` libra. |
| `export.foreignValueCents` | Obrigatório. O valor na moeda estrangeira, em centavos. |
| `export.mode` | Modo de prestação: `1` transfronteiriço (o padrão), `2` consumo no Brasil, `3` presença comercial no exterior, `4` movimento temporário de pessoas. |
| `export.relationship` | Vínculo com o tomador: `0` nenhum (o padrão), `1` controlada, `2` controladora, `3` coligada, `4` matriz, `5` filial, `6` outro. |
| `export.issuerSupport` | Mecanismo de apoio ao comércio exterior usado pelo prestador, de `01` (nenhum, o padrão) a `08`. |
| `export.takerSupport` | Mecanismo de apoio usado pelo tomador, de `01` (nenhum, o padrão) a `26`. |
| `export.shareWithMdic` | `true` para compartilhar a nota com a Secretaria de Comércio Exterior. O padrão é `false`. |

Na exportação, o `nbsCode` é obrigatório. Um tomador no exterior exige o `export`. Um tomador no Brasil pode ter
`export` quando o resultado do serviço acontece fora do país. As regras estão em
[Conformidade do emissor](docs/conformidade.md#exportação-de-serviço).

A isenção de PIS e Cofins da exportação não vai na nota. No Simples Nacional, a receita de exportação é separada na
apuração do PGDAS-D.

### Cancelar

```json
POST /v1/notas/pedido-1001/cancel
{ "reasonCode": "2", "reason": "Venda cancelada e valor devolvido ao cliente" }
```

O `reasonCode` pode ser `1` (erro na emissão), `2` (serviço não prestado, o padrão) ou `9` (outros). O `reason` é
opcional; o governo exige de 15 a 255 caracteres, e textos menores são completados com pontos.

- **200**: cancelada.
- **422**: o governo recusou, e o motivo está em `cancelErrors`. O prazo e as condições para cancelar
  [dependem do município](docs/regras-municipais.md#cancelamento); fora deles, o caminho é pedir a análise fiscal à
  prefeitura, o que este emissor não faz.
- **409**: a nota não está emitida. **404**: a nota não existe. **502**: o governo não respondeu; tente de novo.

### Substituir

Para corrigir uma nota já emitida, emita uma nova, com outro `id` e todos os campos já corrigidos, e diga em
`replaces` qual ela substitui. Quando a
nova é emitida, o governo cancela a antiga, e o emissor marca a antiga como `replaced`, com o `id` da nova em
`replacedBy`.

```json
POST /v1/notas
{
  "id": "invoice-2001-b",
  "taker": { "name": "Acme Inc.", "abroad": { "noNifReason": "2" } },
  "serviceCode": "010101",
  "nbsCode": "115022000",
  "description": "Desenvolvimento de software sob encomenda",
  "valueCents": 1000000,
  "export": { "resultCountry": "US", "currency": "220", "foreignValueCents": 180000 },
  "replaces": { "id": "invoice-2001", "reasonCode": "99", "reason": "Correção do valor em moeda estrangeira" }
}
```

| Campo | O que é |
|---|---|
| `replaces.id` | O `id` da nota a substituir, emitida por este emissor. Ela precisa estar emitida (`issued`). |
| `replaces.accessKey` | No lugar do `id`, a chave de acesso (50 dígitos) de uma nota emitida fora deste emissor, como no portal. |
| `replaces.reasonCode` | `01` desenquadramento do Simples Nacional, `02` enquadramento no Simples Nacional, `03` inclusão retroativa de imunidade ou isenção, `04` exclusão retroativa de imunidade ou isenção, `05` rejeição pelo tomador ou pelo intermediário, `99` outros (o padrão). |
| `replaces.reason` | O motivo, de 15 a 255 caracteres. Obrigatório com `99`. |

As respostas são as da emissão, e mais estas: **404** se a nota do `replaces.id` não existe e **409** se ela não está
emitida. O prazo e as condições para substituir
[dependem do município](docs/regras-municipais.md#substituição).

### Listar

`GET /v1/notas?status=issued&limit=50`: o `status` filtra (`pending`, `unknown`, `issued`, `rejected`, `canceled` ou
`replaced`), e
o `limit` vai até 100 (o padrão é 50). Para a página seguinte, passe em `before` o `createdAt` da última nota da página.

### Fluxo recomendado

1. Quando o pagamento for confirmado, chame `POST /v1/notas` com o identificador da venda.
2. **200**: guarde a nota e mande os `links` ao cliente.
3. **202**: tente de novo mais tarde, com o mesmo pedido. Um cron a cada poucos minutos resolve.
4. **422**: veja `errors`, corrija e envie de novo com o mesmo `id`.
5. Se a venda for estornada, chame `POST /v1/notas/:id/cancel`.

## Configurar pela API (servidor próprio)

No modo servidor próprio, o sistema que usa o emissor pode mandar os dados do prestador e o certificado, sem editar o
`.env`. Tudo exige o token. Fica gravado ao lado do banco (`config.json` e `certificado.pfx`, permissão 600) e vale
mais que o `.env`. O ambiente (`NFSE_ENVIRONMENT`) e o token continuam só no `.env`.

| Rota | O que faz |
|---|---|
| `GET /v1/config` | Dados do prestador, validade e titular do certificado (nunca a senha) e o que falta configurar. |
| `PUT /v1/config` | `{ "vars": { "ISSUER_CNPJ": "…", "ISSUER_SIMPLES_OPTION": "2", … } }`: só as chaves enviadas mudam. Se o resultado for inválido, responde 400 com `problems` e não grava nada. |
| `PUT /v1/certificate` | `{ "pfxB64": "…", "password": "…" }`: confere se abre, se está na validade e se é do CNPJ configurado, grava e passa a usar na hora. |
| `PUT /v1/token` | `{ "token": "…" }` (32 a 256 letras, números, `_` ou `-`): troca o token da API. Vale na hora e o antigo deixa de funcionar. Fica em `config.json`, ao lado do banco, e vale mais que o `API_TOKEN` do .env. Para voltar ao do .env, apague `apiToken` desse arquivo e reinicie. Os links públicos continuam assinados com `LINK_SECRET`, ou com o `API_TOKEN` do .env se ele não existir. |

Sem CNPJ no `.env`, o servidor sobe mesmo assim, e o `/health` mostra o que falta. Na Cloudflare essas rotas
respondem 501: lá o certificado continua indo por `pnpm run certificate`.

## Renovar o certificado

Antes do vencimento, rode `pnpm run certificate novo-certificado.pfx`. As chamadas seguintes já usam o certificado
novo, sem deploy; confira a validade em `GET /health` (`container.certNotAfter`).

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| O `/health` mostra `config` | Corrija as variáveis listadas no `wrangler.jsonc` e rode `pnpm run deploy`. |
| `container.error` diz `no certificate` | Envie o certificado com `pnpm run certificate`. |
| `container.error` diz `cannot open the certificate` | A senha enviada não abre o certificado; rode `pnpm run certificate` de novo. |
| `cityAgreement` sem status 200 | O município não está ativo nesse ambiente (a produção restrita não tem todos), ou o governo recusou o certificado. |
| Nota recusada com `HTTP 403` | O governo recusou o certificado: confira se ele é um e-CNPJ ICP-Brasil do prestador e se está na validade. |
| Nota recusada com `E0120` | Deixe `ISSUER_MUNICIPAL_SUBSCRIPTION` vazio. |
| Nota recusada com `E0116` | A prefeitura cadastrou a empresa no CNC: preencha `ISSUER_MUNICIPAL_SUBSCRIPTION`. |
| Nota recusada com `E0038` ou `E0039` | O convênio do município não está ativo, ou a prefeitura usa sistema próprio e o seu caso não é MEI nem ME/EPP com o ISS apurado pelo Simples. Veja [Municípios](docs/municipios.md). |
| Nota recusada com `E0312` | A prefeitura não tem esse código de serviço parametrizado na data de competência. Confira o `serviceCode`; se estiver certo, fale com a prefeitura. |
| Nota parada em `unknown` | O governo não respondeu. Envie o mesmo pedido mais tarde; se continuar assim, veja o `/health`. |

As outras rejeições ligadas a município, regime e serviço estão em [Rejeições](docs/rejeicoes.md).

## Limitações

Este emissor cobre o caso mais comum de prestação de serviços:

- prestador ME, EPP ou MEI do Simples Nacional, identificado pelo CNPJ;
- serviço prestado no município do prestador, com ISSQN devido e não retido;
- sem regime especial de tributação, deduções, descontos ou tributos federais destacados na nota;
- IBS e CBS só com a classificação (`cIndOp`, `CST` e `cClassTrib`), com o tomador como destinatário, sem
  redução, diferimento, crédito presumido, reembolso nem bens imóveis ou móveis;
- tomador com CPF ou CNPJ, com ou sem endereço no Brasil, ou nota sem tomador;
- uma série de DPS e nenhuma substituição de nota.

Serviços de obra, de eventos e de fornecimento de mão de obra pedem dados que o emissor não envia. A lista completa
está em [Conformidade do emissor](docs/conformidade.md).

O governo muda o leiaute por meio de notas técnicas e costuma liberar as mudanças antes na produção restrita, que desde
dezembro de 2026 só aceita o leiaute 1.02 da NT 009 (a produção segue no 1.01). O emissor manda a versão certa para cada
ambiente; quando a produção passar para o 1.02, basta trocar `LAYOUT_VERSION` em `src/dps.ts` e os XSDs de
`schemas/production`. Se a produção restrita recusar com E1235 ("Falha no esquema XML"), o governo publicou um leiaute
mais novo e o `src/dps.ts` precisa acompanhar. Duas mudanças previstas atingem
o Simples Nacional: os campos novos da NT 009, que o emissor ainda não envia, e, em 1º/1/2027, o IBS e a CBS, que ele
já monta quando os códigos estão configurados. Veja
[o que muda em 2027](docs/quem-pode-usar.md#o-que-muda-em-2027).

## Desenvolvimento

```sh
pnpm test            # documentos contra os XSDs oficiais, assinaturas e fluxos de emissão e cancelamento
pnpm run typecheck
pnpm run dev         # roda tudo na sua máquina, com o container no Docker
```

Os testes usam o `xmllint` e o `xmlsec1`. No macOS, rode `brew install libxmlsec1` (o `xmllint` já vem no sistema); no
Debian ou no Ubuntu, `sudo apt install libxml2-utils xmlsec1`.

Para o `pnpm run dev`, crie um `.dev.vars` a partir do `.dev.vars.example`, com o `.pfx` em base64 em `CERT_PFX_B64_1`.

Contribuições são bem-vindas: abra uma issue ou um pull request, com `pnpm test` e `pnpm run typecheck` passando.

## Segurança

- Use o token da API só no servidor, nunca no navegador ou em apps.
- O certificado e a senha ficam guardados como secrets na Cloudflare. O `.gitignore` bloqueia arquivos `.pfx`, `.p12`,
  `.pem` e `.key`; nunca coloque esses arquivos no repositório.
- Os links públicos das notas são assinados com uma chave derivada do token.

## Aviso

Este projeto não tem vínculo com a Receita Federal nem com o Sistema Nacional NFS-e e é distribuído sem garantia (veja a
[licença](LICENSE)). A responsabilidade pelas notas é de quem as emite: confirme a configuração fiscal com o seu
contador.

## Referências

- [Municípios, regimes e regras da NFS-e Nacional](docs/README.md): a documentação deste projeto
- [Portal da NFS-e](https://www.gov.br/nfse)
- [Documentação técnica](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica)
- [Manual das APIs para contribuintes (PDF)](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-apis-adn-sistema-nacional-nfse.pdf)
- [Produção restrita](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/producao-restrita)
- [Preços dos containers da Cloudflare](https://developers.cloudflare.com/containers/pricing/)

## Licença

[MIT](LICENSE)

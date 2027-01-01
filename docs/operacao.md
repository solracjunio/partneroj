# Operação

Como colocar o Partneroj no ar e mantê-lo funcionando. O stack de produção fica em `infra/production/` e roda na VPS (`ssh partneroj`).

## O que roda no servidor

| Serviço | O que faz | Usuário do banco |
| --- | --- | --- |
| `postgres` | Postgres 18. Nenhuma porta aberta fora do Docker | — |
| `migrate` | Roda uma vez a cada deploy e termina: migrations, login da aplicação e instalação do pg-boss | `partneroj` (dono das tabelas) |
| `api` | API (NestJS), atrás do Caddy em `/api/` | `partneroj_api` (papel `partneroj_app`) |
| `worker` | Jobs do pg-boss | `partneroj_api` |
| `caddy` | HTTPS automático, o app web em `/` e o protótipo do bloco 0 em `/prototipo/` | — |
| `uptime-kuma` | Monitoramento e alertas no celular, pelo ntfy. O painel só abre por túnel SSH | — |
| `backup` | Não fica no ar. Os timers do systemd e o `deploy.sh` o chamam para fazer backup ou testar a restauração | `partneroj` |

A API e o worker nunca usam o dono das tabelas. O papel `partneroj_app` não pode alterar nem apagar lançamentos e auditoria, nem desligar os triggers que protegem essas tabelas (migration `0006`). O superusuário pode, e isso está declarado no plano.

A [demo](#demo) é um segundo projeto do Compose no mesmo servidor, sem portas próprias.

Só o Caddy publica portas. Portas publicadas pelo Docker passam por cima do ufw, por isso nenhum outro serviço publica a sua.

## Primeiro deploy (uma vez)

1. Derrubar o stack do teste guiado, que ocupa as portas 80 e 443. Os dados coletados ficam em `~/prototype-test/data/`:

   ```sh
   ssh partneroj 'cd ~/prototype-test && docker compose down'
   ```

2. Clonar o repositório e criar o `.env` com senhas geradas no próprio servidor, sem que elas passem pelo seu computador:

   ```sh
   ssh partneroj
   git clone https://github.com/solracjunio/partneroj.git ~/partneroj
   cd ~/partneroj/infra/production
   { echo "DOMAIN=partneroj.com.br"
     echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)"
     echo "APP_DB_PASSWORD=$(openssl rand -hex 32)"
     echo "RESTIC_PASSWORD=$(openssl rand -hex 32)"
     echo "BACKUP_DIR=/srv/partneroj-backup"
     echo "UPLOADS_DIR=/srv/partneroj-uploads"; } > .env
   chmod 600 .env
   ```

3. Preparar o backup (a seção [Backup](#backup)).

4. Fazer o deploy, como em qualquer outra vez (a seção abaixo).

**Guardar uma cópia do `.env` fora do servidor**, num gerenciador de senhas. Sem a `RESTIC_PASSWORD`, nenhum backup pode ser lido, nunca. Sem a `POSTGRES_PASSWORD`, fica mais difícil entrar como dono num servidor restaurado.

## Deploy

Do seu computador, depois do merge na `main`:

```sh
infra/production/deploy.sh
```

O script, na VPS:

1. atualiza `~/partneroj` para `origin/main` (ou para o commit passado como argumento);
2. constrói as imagens no próprio servidor, com os containers antigos ainda no ar;
3. faz um **backup marcado `pre-deploy`**, imediatamente antes das migrations. Se o backup falhar, o deploy para aqui;
4. roda o `migrate` e só sobe a API e o worker se ele terminar sem erro;
5. espera a API responder `/health`;
6. sobe a [demo](#demo), se `infra/demo/.env` existir, e só então termina com sucesso. Se só a demo falhar, o script termina com erro, mas a produção já está no ar.

Se o `migrate` falhar, os containers antigos continuam no ar e o script termina com erro. Para ver o motivo:

```sh
ssh partneroj 'cd ~/partneroj && docker compose -f infra/production/compose.yml logs migrate'
```

**Voltar a uma versão anterior:** `infra/production/deploy.sh <commit>`. Isso só desfaz o código. Uma migration já aplicada continua no banco, e por isso as mudanças de schema seguem a regra do plano: compatíveis, em duas etapas (expandir e depois contrair). Se uma migration estragou dados, restaure o backup `pre-deploy` daquele deploy (a seção [Restaurar de verdade](#restaurar-de-verdade)).

Depois da `0020`, dá para voltar no máximo ao commit da `0019` ([#141](https://github.com/solracjunio/partneroj/pull/141)). O código anterior a ele não grava `audit_log.partnership_id`, e toda ação auditada falha.

## Sociedade e convites pelo servidor

Algumas coisas não dá para fazer pelo app: criar a primeira sociedade e os primeiros convites, quando ninguém tem sessão ainda, e o procedimento de emergência. O `admin-cli` faz isso no servidor. Ele conecta com o login da aplicação (`partneroj_api`), não com o dono das tabelas, e registra cada mudança na auditoria com autor nulo. É assim que a auditoria distingue um comando do servidor de uma ação de um sócio.

Os nomes dos sócios só são digitados aqui, no terminal da VPS. Eles nunca vão para o repositório.

```sh
ssh partneroj
cd ~/partneroj
cli="docker compose -f infra/production/compose.yml run --rm --no-deps api node packages/db/dist/admin-cli.js"
```

**Criar a sociedade** (uma vez). Toda sociedade precisa de pelo menos 2 administradores (plano, seção 2):

```sh
$cli create-partnership --name "<nome da obra>" --admin "<nome>" --admin "<nome>" [--partner "<nome>"] [--reader "<nome>"] [--ballot-rule majority|unanimity]
```

**Regra das votações sobre lançamentos** (ADR 0004): `majority` (mais da metade do eleitorado) ou `unanimity` (todos). Sem `--ballot-rule`, a sociedade nasce com `majority`. Para trocar depois:

```sh
$cli set-ballot-rule <id da sociedade> unanimity
```

O comando responde `entry ballots: majority -> unanimity`, ou `already unanimity` quando a regra já era essa (aí nada é gravado). A troca vai para a auditoria com o antes e o depois. Uma votação já aberta continua com a regra com que abriu, e só as próximas usam a nova. Votações sobre membros são sempre por maioria.

**Criar o projeto** (a obra) com o peso de cada sócio. O id da sociedade aparece no fim de cada linha de `$cli list-members`. Os pesos são fixos durante todo o projeto (ADR 0002), e a ordem de desempate é sorteada na criação e impressa pelo comando. Leitores não têm peso.

```sh
$cli create-project --partnership <id da sociedade> --name "<nome>" --starts-on AAAA-MM-DD --weight <id do membro>=<peso> --weight ...
```

**Criar as categorias** da sociedade, que são os botões de "O que foi" no app. Um nome que já existe é ignorado:

```sh
$cli add-categories --partnership <id da sociedade> --name Material --name Taxas --name Outro
```

**Gerar um convite** para um membro (o id vem de `$cli list-members`):

```sh
$cli invite <id do membro>
```

O comando imprime o link `https://<domínio>/convite/<token>`. Ele vale por 24 h e serve para um toque só. Mande por mensagem ou mostre como QR Code. O token não fica guardado (só o hash dele), então não dá para mostrar o mesmo link de novo: se ele se perder, gere outro convite. O convite novo cancela o anterior que ainda não foi usado, e só o link mais novo funciona.

### Procedimento de emergência

Use quando **nenhum administrador consegue entrar**. Se ainda houver um com acesso, ele resolve pelo app: revoga o acesso perdido e gera um novo convite para o membro existente.

1. Obtenha o ID da sociedade com `$cli list-members` e rode:

   ```sh
   $cli emergency-invite --partnership <id da sociedade> --name "<nome do novo administrador>"
   ```

2. Guarde o ID do novo membro e entregue o link em particular à pessoa convidada. O link vale por 24 h e só pode ser usado uma vez. Se vencer ou se perder, use `$cli invite <id do novo membro>` para substituí-lo. Cada execução de `emergency-invite` cria outro membro.
3. Depois de entrar, o novo administrador deve revisar e revogar os acessos afetados se houve perda ou roubo de aparelho.

A criação é registrada em **Atividades** e enviada por push aos aparelhos inscritos com sessão ativa na sociedade. O push abre Atividades e não inclui o nome nem o link. A auditoria registra `member.emergency_create` e `invite.create` com autor nulo.

O novo administrador já conta no eleitorado das votações sobre lançamentos abertas depois do comando, mesmo antes de aceitar o convite. Isso importa especialmente em votações por unanimidade. As votações já abertas e os pesos dos projetos não mudam.

## Comprovantes

As fotos e os PDFs dos comprovantes ficam em `/srv/partneroj-uploads` (`UPLOADS_DIR` no `.env`), um diretório do host montado na API. Pelo mesmo motivo do backup, não é um volume do Docker: um `docker compose down -v` apaga os volumes. A API grava ali como o usuário `node` (uid 1000), e o backup lê como o grupo `postgres` (gid 70).

Cada arquivo fica em `receipts/<id do lançamento>/<sha256>.jpg` (ou `.pdf`). As fotos são reencodadas em JPEG de no máximo 2000 px, sem EXIF (a posição de GPS do celular sai junto). Como o nome vem do conteúdo, a mesma foto enviada de novo cai no mesmo arquivo.

**Preparar (uma vez, antes do primeiro deploy com comprovantes):**

```sh
ssh partneroj
sudo install -d -o 1000 -g 70 -m 750 /srv/partneroj-uploads
echo "UPLOADS_DIR=/srv/partneroj-uploads" >> ~/partneroj/infra/production/.env
```

Sem a variável, o deploy para logo no começo (`UPLOADS_DIR` é obrigatória no `compose.yml`).

## Backup

Um repositório **restic** criptografado em `/srv/partneroj-backup`, no disco da VPS, fora de qualquer volume do Docker. Um `docker compose down -v` apaga os volumes, e não pode levar o backup junto com o banco.

Cada snapshot guarda:

- `partneroj.dump`: o banco inteiro (`pg_dump`, formato custom);
- `roles.sql`: os papéis do cluster, sem as senhas. O `pg_dump` não os inclui, e o banco depende de `partneroj_app`.
- `/uploads`: os arquivos dos comprovantes. O dump é feito antes de ler os arquivos, e a API grava o arquivo antes da linha no banco. Então todo comprovante do dump tem o seu arquivo no mesmo snapshot.

| Quando | O quê | Como |
| --- | --- | --- |
| Toda noite, 03:30 (Brasília) | Backup `daily` | `partneroj-backup.timer` |
| Antes de cada migration | Backup `pre-deploy` | `deploy.sh` |
| Todo domingo, 05:00 | Teste de restauração | `partneroj-restore-check.timer` |
| De hora em hora, no minuto 15 | Cópia para o PC de casa, se ele estiver ligado | `partneroj-offsite-copy.timer` |

**Retenção** (plano, seção 11): 7 diários, 4 semanais e 12 mensais. Além disso, **todos** os snapshots dos últimos 7 dias são guardados, para que o backup `pre-deploy` de um dia com dois deploys não seja apagado pelo segundo.

O teste de restauração roda toda semana, mais que o mensal do plano. O Uptime Kuma não aceita um intervalo de heartbeat maior que cerca de 24 dias, e um teste mensal daria alarme falso todo mês.

O teste de restauração também confere os comprovantes: cada linha de `receipts` do banco restaurado precisa ter o seu arquivo no snapshot, com o mesmo SHA-256.

### Preparar (uma vez)

```sh
ssh partneroj
# a pasta do repositório, do usuário postgres (uid 70) da imagem de backup
sudo install -d -o 70 -g 70 -m 700 /srv/partneroj-backup
# os timers
sudo cp ~/partneroj/infra/production/systemd/partneroj-* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now partneroj-backup.timer partneroj-restore-check.timer
```

O primeiro backup cria o repositório. Para fazer um na hora:

```sh
cd ~/partneroj && docker compose -f infra/production/compose.yml run --rm backup
```

**A senha do restic** (`RESTIC_PASSWORD` no `.env`) fica no gerenciador de senhas e **num papel lacrado com outro sócio**. Não há como recuperá-la: sem ela, os backups são ilegíveis.

### Cópia fora do servidor (PC de casa)

Uma segunda cópia do repositório restic, no PC de casa, para que o backup sobreviva à perda da VPS. O PC fica atrás de CGNAT, então é **ele** que abre um túnel **WireGuard** até a VPS. Quando o PC está ligado, a VPS copia por esse túnel os snapshots novos (`restic copy`) para um **rest-server** no PC.

```
VPS 10.77.0.1  ◄══ túnel WireGuard (o PC abre, keepalive de 25 s) ══  PC 10.77.0.2
  restic copy  ── HTTP :8000, usuário e senha ──►  rest-server --append-only, G:\partneroj-backup
```

**Proteções:**

- **`--append-only`:** o rest-server aceita snapshots novos e recusa apagar ou sobrescrever (403). Mesmo com a VPS invadida, a senha do restic e a do rest-server em mãos, ninguém consegue destruir a cópia de casa pela rede. Isso foi testado: um `restic forget --prune` vindo da VPS foi recusado.
- **O firewall do Windows** só aceita a porta 8000 vinda de `10.77.0.1` pela placa do túnel `partneroj`. A senha do rest-server fica na VPS (`OFFSITE_PASSWORD` no `.env`), e o PC guarda só o hash bcrypt.
- **A pasta `G:\partneroj-backup`** só pode ser acessada por SYSTEM e Administradores. Um programa rodando com a sua conta não consegue ler nem alterar os backups.
- **A mesma senha do restic** dos backups da VPS abre esta cópia. O envelope lacrado vale para as duas.

#### Preparar a VPS (uma vez)

```sh
sudo apt-get install -y wireguard-tools
# chave privada gerada no servidor, só ele a vê
priv=$(wg genkey)
printf '[Interface]\nAddress = 10.77.0.1/24\nListenPort = 51820\nPrivateKey = %s\n' "$priv" \
  | sudo tee /etc/wireguard/wg0.conf >/dev/null
sudo chmod 600 /etc/wireguard/wg0.conf
sudo systemctl enable --now wg-quick@wg0
sudo ufw allow 51820/udp comment "WireGuard backup tunnel"
sudo wg show wg0 public-key   # vai no túnel do PC
# a senha do rest-server, no .env, e o hash dela para o PC
echo "OFFSITE_PASSWORD=$(openssl rand -hex 32)" >> ~/partneroj/infra/production/.env
docker run --rm httpd:2.4-alpine htpasswd -nbB -C 12 partneroj "<OFFSITE_PASSWORD>"
```

#### Preparar o PC (uma vez)

1. Instalar o WireGuard: `winget install --id WireGuard.WireGuard -e`.
2. No app: **Adicionar túnel → Adicionar túnel vazio**, com o nome `partneroj`. O app gera a chave privada. Complete com:

   ```ini
   [Interface]
   PrivateKey = (gerada pelo app)
   Address = 10.77.0.2/32

   [Peer]
   PublicKey = <chave pública da VPS>
   AllowedIPs = 10.77.0.1/32
   Endpoint = 187.41.120.97:51820
   PersistentKeepalive = 25
   ```

   O endpoint vai pelo IP porque o domínio também tem registro IPv6, e numa rede só IPv4 o túnel não subiria.
3. Na VPS, acrescentar o PC como peer, com a chave **pública** dele:

   ```sh
   printf '\n[Peer]\nPublicKey = <chave pública do PC>\nAllowedIPs = 10.77.0.2/32\n' | sudo tee -a /etc/wireguard/wg0.conf
   sudo wg set wg0 peer '<chave pública do PC>' allowed-ips 10.77.0.2/32
   ```

4. **Ativar** o túnel no app. Ele fica como serviço automático do Windows e sobe no boot.
5. Num PowerShell **como administrador**, rodar `infra/home-pc/setup-rest-server.ps1` com o hash. Use **aspas simples**, porque o hash tem `$`:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\setup-rest-server.ps1 -Htpasswd 'partneroj:$2y$12$...'
   ```

   Ele baixa o rest-server 0.14.0 e confere o SHA256, cria a pasta com as permissões, a tarefa agendada (no boot, como SYSTEM) e a regra de firewall.
6. Na VPS, instalar o timer: `sudo cp ~/partneroj/infra/production/systemd/partneroj-offsite-copy.* /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now partneroj-offsite-copy.timer`.

O PC não pode entrar em suspensão, ou fica fora do ar enquanto dorme. Hoje a suspensão automática está desligada.

#### Conferir

```sh
sudo wg show wg0                       # "latest handshake" recente = túnel de pé
docker compose -f infra/production/compose.yml run --rm backup copy-offsite.sh
```

#### Limpar snapshots antigos no PC (uma vez por ano)

Por ser append-only, a cópia de casa só cresce. A limpeza é feita **no próprio PC**, nunca pela rede. Num PowerShell como administrador, com o [restic para Windows](https://github.com/restic/restic/releases):

```powershell
$env:RESTIC_REPOSITORY = 'G:\partneroj-backup\partneroj'
restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 12 --prune
```

Ele pede a senha do restic (a mesma do `.env`).

### Testar a restauração

O teste restaura o snapshot num Postgres novo e vazio, que só existe dentro do container e some no fim. Produção é só lida. O teste confere:

- se o restore termina sem erro e todas as tabelas podem ser lidas;
- se `entries` e `audit_log`, que no app só recebem inserções e têm ids em ordem de tempo (uuidv7), são **idênticos** em produção até o último id do backup. Uma linha alterada ou apagada depois do backup muda o hash;
- **a regra de ouro**, assim que o relatório de saldos existir (bloco 4).

O hash é da linha inteira. Uma migration que acrescenta uma coluna a uma dessas tabelas, ou preenche linhas antigas, faz um snapshot feito **antes** dela sair como `DIFFERENT from production` sem que ninguém tenha adulterado nada. É o caso da `0019`, que criou e preencheu `audit_log.partnership_id`. Vale também para o `pre-deploy` daquele deploy e para o teste semanal, que usa o snapshot mais recente. Para conferir a auditoria, use um snapshot feito depois.

```sh
cd ~/partneroj
# o mais recente
docker compose -f infra/production/compose.yml run --rm backup restore-check.sh
# um snapshot específico
docker compose -f infra/production/compose.yml run --rm backup restic snapshots
docker compose -f infra/production/compose.yml run --rm backup restore-check.sh <id>
```

O resultado termina em `restore check passed` ou `restore check FAILED`. Para **investigar uma suspeita de alteração**, teste um snapshot *anterior* à suspeita. O mais recente já contém o estado atual, alterado ou não.

### Restaurar de verdade

Só em caso de perda: servidor novo, banco corrompido ou migration que estragou dados.

1. **Fazer um backup do estado atual**, mesmo estragado: `docker compose ... run --rm backup backup.sh before-restore`.
2. Parar a API e o worker: `docker compose -f infra/production/compose.yml stop api worker caddy`.
3. Apagar o banco, criá-lo vazio e restaurar o snapshot, como dono. Não use `pg_restore --clean`: ele falha nas tabelas particionadas do pg-boss.

   ```sh
   docker compose -f infra/production/compose.yml run --rm backup bash -c 'set -e
     restic dump <id> /tmp/backup/partneroj.dump > /tmp/partneroj.dump
     psql -d postgres -v ON_ERROR_STOP=1 \
       -c "DROP DATABASE partneroj WITH (FORCE)" \
       -c "CREATE DATABASE partneroj OWNER partneroj"
     pg_restore --dbname=partneroj --exit-on-error /tmp/partneroj.dump'
   ```

   Num **servidor novo**, aplique antes os papéis, que o `pg_dump` não leva:

   ```sh
   docker compose -f infra/production/compose.yml run --rm backup bash -c \
     "restic dump <id> /tmp/backup/roles.sql | grep -v '^CREATE ROLE partneroj;\$' | psql -d postgres -v ON_ERROR_STOP=1"
   ```
4. Restaurar os arquivos dos comprovantes do mesmo snapshot. O container de backup roda sem nenhuma capacidade do Linux. Para esta execução, devolva só `CHOWN` e `FOWNER`, senão os arquivos voltam com o dono errado e o `restic` termina com erro. O destino precisa ser uma pasta do root:

   ```sh
   sudo install -d -o 0 -g 0 -m 700 /srv/partneroj-uploads-restore
   docker compose -f infra/production/compose.yml run --rm --user root \
     --cap-add CHOWN --cap-add FOWNER -v /srv/partneroj-uploads-restore:/restore \
     backup restic restore <id> --target /restore --include /uploads
   sudo cp -a /srv/partneroj-uploads-restore/uploads/. /srv/partneroj-uploads/
   sudo rm -r /srv/partneroj-uploads-restore
   ```

5. Fazer o deploy de novo (`deploy.sh`). O `migrate` aplica a senha do `partneroj_api`, que o backup não guarda.
6. Conferir o app e, quando existir, a regra de ouro.

### Zerar o banco (antes de começar a usar de verdade)

Enquanto o app é testado com dados fictícios, a produção acumula sociedades e lançamentos de teste. A auditoria só aceita inserção, então eles não podem ser apagados pelo caminho normal. Antes de entrar com os dados reais, o banco é recriado vazio. Isso foi feito uma vez em 09/11/2026. A próxima é no início do uso real: siga a ordem de [`v1.0.md`](v1.0.md).

```sh
cd ~/partneroj
compose="docker compose -f infra/production/compose.yml"
$compose run --rm backup backup.sh before-restore   # o estado de teste fica num snapshot
$compose stop api worker caddy
$compose run --rm backup psql -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE partneroj WITH (FORCE)" \
  -c "CREATE DATABASE partneroj OWNER partneroj"
sudo find /srv/partneroj-uploads -mindepth 1 -delete   # os comprovantes de teste
```

Depois, rode o `deploy.sh`. O `migrate` cria tudo de novo num banco vazio. Enquanto o site estiver fora, o Uptime Kuma avisa a queda pelo ntfy, e isso é esperado.

## Monitoramento

O **Uptime Kuma** roda na VPS e avisa no celular pelo **ntfy**. O que ele vigia:

| Monitor | Tipo | Alerta quando |
| --- | --- | --- |
| API | HTTP em `https://partneroj.com.br/api/health`, a cada 60 s | a API não responde, ou o certificado vence em menos de 14 dias |
| Backup diário | Push (heartbeat), intervalo de 26 h | um backup falha, ou nenhum chega em 26 h |
| Teste de restauração | Push (heartbeat), intervalo de 8 dias | um teste falha, ou nenhum chega em 8 dias |
| Cópia fora do servidor | Push (heartbeat), intervalo de 3 dias | uma cópia falha, ou nenhuma dá certo em 3 dias (plano, seção 11) |

O backup, o teste e a cópia avisam o Kuma ao terminar (`up`) ou ao falhar (`down`). Um PC desligado não é falha: a cópia simplesmente não acontece, e só depois de 3 dias sem nenhuma cópia o Kuma avisa. Se um deles nem chegar a rodar (container quebrado, timer parado, servidor desligado), o aviso que não chega dispara o alerta do mesmo jeito.

### Vigilância de fora da VPS (Healthchecks.io)

O Kuma está na mesma VPS: se ela cair inteira, ele cai junto e não avisa. Por isso a VPS manda, a cada 5 minutos, um "estou viva" para o **Healthchecks.io**, um serviço de fora (software BSD, que também pode ser auto-hospedado). Se o sinal parar por mais de 15 minutos (período de 5 mais tolerância de 10), ele avisa pelo **mesmo tópico do ntfy**.

O script (`infra/production/heartbeat-external.sh`) só manda o sinal se o **Kuma estiver saudável**. Se o Kuma estiver parado ou doente, ele manda `/fail`, que avisa na hora. Assim:

| O que cai | Quem avisa |
| --- | --- |
| A API, um backup, o teste de restauração, a cópia | Uptime Kuma |
| O Uptime Kuma | Healthchecks.io, na hora |
| A VPS inteira (ou a rede dela) | Healthchecks.io, em até 15 min |

#### Configurar (uma vez)

1. Em https://healthchecks.io, criar um check `Partneroj VPS` com período de **5 minutos** e tolerância (*grace time*) de **10 minutos**.
2. Em **Integrations**, adicionar o **ntfy** com o mesmo tópico e o servidor `https://ntfy.sh`, e ligá-lo para esse check.
3. Colocar a *Ping URL* no `.env` do servidor: `HEALTHCHECKS_PING_URL=https://hc-ping.com/<uuid>`.
4. Instalar o timer: `sudo cp ~/partneroj/infra/production/systemd/partneroj-heartbeat.* /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now partneroj-heartbeat.timer`.

### Abrir o painel

O painel não fica na internet. Ele escuta só em `127.0.0.1:3001` do servidor, e você chega até ele por um túnel SSH:

```sh
ssh -N -L 3001:localhost:3001 partneroj
# e abra http://localhost:3001 no navegador; Ctrl+C fecha o túnel
```

### Configurar (uma vez)

Os nomes dos menus abaixo são os da tradução para português e podem variar um pouco entre versões do Kuma.

1. **No celular:** instale o app **ntfy** (Android ou iOS) e assine um tópico com nome **longo e aleatório**, por exemplo o resultado de `openssl rand -hex 12` com o prefixo `partneroj-`. Quem souber o nome do tópico vê os alertas e pode mandar alertas falsos, por isso ele funciona como uma senha.
2. **No painel**, na primeira vez: escolha o banco **SQLite** (embutido, guardado no volume `uptime-kuma-data`) e crie o usuário administrador com uma senha forte. Guarde a senha no gerenciador de senhas.
3. **Configurações → Notificações → Configurar notificação:** tipo **ntfy**, servidor `https://ntfy.sh` e o tópico do passo 1. Marque **Ativado por padrão** e **Aplicar em todos os monitores existentes**. Clique em **Testar**: a notificação deve chegar no celular.
4. **Adicionar monitor**, três vezes:
   - **HTTP(s)**, nome `API`, URL `https://partneroj.com.br/api/health`, intervalo 60 s, 2 tentativas. Em Avançado, marque **Notificação de vencimento do certificado**.
   - **Push**, nome `Backup diário`, intervalo de heartbeat `93600` (26 h).
   - **Push**, nome `Teste de restauração`, intervalo de heartbeat `691200` (8 dias).
   - **Push**, nome `Cópia fora do servidor`, intervalo de heartbeat `259200` (3 dias).
5. Cada monitor **Push** mostra uma URL `http://localhost:3001/api/push/<token>?status=up&msg=OK&ping=`. No `.env` do servidor, guarde só o começo dela, com o host trocado pelo nome do serviço:

   ```sh
   BACKUP_PUSH_URL=http://uptime-kuma:3001/api/push/<token do backup>
   RESTORE_CHECK_PUSH_URL=http://uptime-kuma:3001/api/push/<token do teste>
   OFFSITE_PUSH_URL=http://uptime-kuma:3001/api/push/<token da cópia>
   ```

   O token é um segredo: quem tiver um pode fingir que o backup rodou.

6. Rodar um backup e um teste na hora, e conferir que os dois monitores ficam verdes:

   ```sh
   sudo systemctl start partneroj-backup.service partneroj-restore-check.service
   ```

## Demo

`demo.partneroj.com.br` é a demo do portfólio ([bloco 6](bloco-6.md)), com dados fictícios. É o projeto `partneroj-demo` do Compose (`infra/demo/`):

| Serviço | O que faz |
| --- | --- |
| `postgres` | O banco da demo, num volume próprio |
| `migrate` | Prepara o banco a cada subida |
| `demo-api` | A API em modo demo ([ADR 0010](adr/0010-login-de-visitante-na-demo.md)), com os comprovantes num volume próprio |

Não há worker, chaves VAPID nem backup. O web é servido pelo Caddy da produção, que repassa o `/api` da demo para a `demo-api` pela rede `partneroj-demo-edge`. Só os dois estão nessa rede, e a demo não alcança o banco, os arquivos nem os segredos da produção. Cada serviço tem limite de 256 MB de memória.

### Preparar (uma vez)

1. Conferir a memória e o disco livres: `ssh partneroj 'free -h && df -h /'`. A demo parada usa perto de 110 MB.
2. Criar no DNS o registro `demo`, com os mesmos IPv4 e IPv6 do domínio principal. Sem ele, o Caddy não consegue o certificado da demo (a produção não é afetada).
3. Criar o `.env` da demo, com senhas próprias:

   ```sh
   ssh partneroj
   cd ~/partneroj && git fetch && git checkout --detach origin/main
   cd infra/demo
   { echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)"
     echo "APP_DB_PASSWORD=$(openssl rand -hex 32)"; } > .env
   chmod 600 .env
   ```

4. Fazer o [deploy](#deploy), do seu computador.
5. No painel do Uptime Kuma ([como abrir](#abrir-o-painel)), criar três monitores:
   - **HTTP(s)**, nome `Demo`, URL `https://demo.partneroj.com.br/api/demo`, intervalo 60 s, **5 tentativas** (o reset deixa a API fora por cerca de um minuto);
   - **Push**, nome `Reset da demo`, intervalo de heartbeat `93600` (26 h);
   - **Push**, nome `Disco`, intervalo de heartbeat `10800` (3 h).
6. Pôr as URLs dos dois monitores Push no `.env` da demo. Os timers rodam no servidor, fora do Docker, por isso o host é `127.0.0.1`:

   ```sh
   DEMO_RESET_PUSH_URL=http://127.0.0.1:3001/api/push/<token do reset>
   DISK_PUSH_URL=http://127.0.0.1:3001/api/push/<token do disco>
   ```

7. Instalar os timers e rodar os dois uma vez:

   ```sh
   sudo cp ~/partneroj/infra/demo/systemd/partneroj-* /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now partneroj-demo-reset.timer partneroj-disk-check.timer
   sudo systemctl start partneroj-demo-reset.service partneroj-disk-check.service
   ```

### Conferir depois do primeiro deploy

1. `https://partneroj.com.br` continua entrando com a digital, e `https://partneroj.com.br/api/demo` responde 404.
2. Numa janela anônima do celular, abrir `https://demo.partneroj.com.br`, tocar em **Entrar como visitante** e chegar aos saldos em até 30 segundos.
3. Lançar um gasto, rodar `sudo systemctl start partneroj-demo-reset.service` e recarregar a página: a sessão acabou e o app volta à primeira tela.
4. Os três monitores ficam verdes.

### Reset diário

Às **04:30** (Brasília), depois do backup da produção, o `partneroj-demo-reset.timer` roda `infra/demo/reset.sh`: apaga o banco e os arquivos da demo (`down --volumes`) e sobe tudo de novo. Para zerar na hora, `sudo systemctl start partneroj-demo-reset.service`; o motivo de uma falha está em `journalctl -u partneroj-demo-reset`.

### Alerta de disco

O visitante pode lançar sem limite até o reset, e o disco é o mesmo da produção. De hora em hora, `infra/demo/disk-check.sh` avisa o Kuma, que alerta quando o disco passa de **80%** (`DISK_LIMIT_PERCENT` no `.env` da demo muda o limite). Se o alerta vier da demo, rode o reset.

## Chaves do Web Push (VAPID)

As notificações push são assinadas com um par de chaves **VAPID**. Ele é gerado **uma única vez**, no servidor, e **nunca muda**: cada inscrição de push feita por um celular fica presa à chave pública. Com chaves novas, todas as inscrições param de funcionar sem nenhum erro visível, e cada sócio teria de reativar as notificações.

- A **API** recebe só a `VAPID_PUBLIC_KEY`, que entrega ao navegador na inscrição.
- O **worker** recebe também a `VAPID_PRIVATE_KEY`, porque é ele quem envia os pushes. Uma API invadida não consegue assinar um push.
- O `subject` é `https://partneroj.com.br`, sem e-mail.

Gerar, só se ainda não houver `VAPID_` no `.env`:

```sh
cd ~/partneroj
grep -q '^VAPID_PUBLIC_KEY=' infra/production/.env || \
  docker run --rm -v "$PWD/infra/production:/s:ro" node:26-alpine \
    node /s/generate-vapid-keys.mjs >> infra/production/.env
```

**As duas chaves vão para o gerenciador de senhas**, como o resto do `.env`. Se o servidor for perdido, elas precisam voltar iguais.

## Avisos: conferir se estão saindo

O caminho de um aviso passa por duas filas do pg-boss. O `entry-notification` é gravado na mesma transação do lançamento; o `emergency-notification`, na da criação do administrador; e o `role-change-notification`, na da promoção ou do rebaixamento. Mudanças de papel aparecem em **Atividades** para toda a sociedade. O push chega aos aparelhos inscritos com sessão ativa na mesma sociedade, menos os de quem fez a alteração. Ele abre Atividades e não traz nomes. O worker transforma cada aviso num `push-delivery` **por celular**, e cada entrega é enviada e repetida sozinha. O worker escreve uma linha por job, só com ids e resultado, nunca nomes ou valores:

```sh
ssh partneroj 'cd ~/partneroj && docker compose -f infra/production/compose.yml logs --since 1h worker'
```

| Resultado | Quer dizer |
|---|---|
| `entry-notification …: N to send` | N celulares a avisar (0: ninguém mais tem os avisos ligados, ou o lançamento tem mais de 24 h) |
| `emergency-notification …: N to send` | N celulares da sociedade a avisar (0: nenhum aparelho elegível ou atividade com mais de 24 h) |
| `role-change-notification …: N to send` | N celulares da sociedade, exceto os do autor (0: nenhum aparelho elegível ou atividade com mais de 24 h) |
| `push-delivery …: sent (201)` | o serviço de push (Google, Mozilla…) aceitou; dali até o celular é com ele. Se o aviso demorar a chegar com `sent` rápido, veja a bateria do navegador no celular ("Sem restrições") |
| `gone (410)` | o serviço não conhece mais a inscrição (404 ou 410); ela foi apagada, e o sócio precisa tocar em "Ativar avisos" de novo |
| `refused (403)` | outro erro 4xx, que se repetiria; não é tentado de novo. **403**: a inscrição foi feita com outra chave VAPID (desligar e ativar os avisos de novo naquele celular deve resolver: "Desligar" apaga a inscrição antiga no servidor e no navegador, e "Ativar" cria outra com a chave atual); **413**: aviso grande demais; **400**: pedido inválido |
| `expired` | passou das 24 h sem conseguir enviar |
| `no-target` | a sessão daquele celular foi revogada ou expirou, ou o aviso foi desligado |
| `unsafe` | endereço fora dos serviços de push conhecidos; nunca é chamado |
| `… try N failed: push service answered 503` | a tentativa N falhou e o pg-boss tenta de novo com espera crescente (até cerca de uma hora, nunca depois das 24 h). Vale para 429 e 5xx do serviço de push |
| `… try N failed: ECONNRESET` | falha de rede, também repetida. Aparece só o código do erro: a mensagem pode conter o endereço da inscrição, que é secreto |

## Entrada: limite por endereço e limpeza dos desafios

As rotas de entrada não pedem sessão: ver o convite, aceitar o convite, pedir o desafio da digital e entrar com a digital. Qualquer um na internet pode chamá-las, e pedir o desafio grava uma linha em `webauthn_challenges`. Por isso:

- **Limite:** 30 pedidos por minuto, por rota, de um mesmo endereço (`apps/api/src/auth/throttle.ts`). Acima disso, a API responde **429** `too_many_requests`. O limite é folgado porque as operadoras de celular põem muitos aparelhos atrás de um endereço só, e dois sócios podem dividir o mesmo. O endereço é o que o Caddy repassa no `X-Forwarded-For`. A contagem fica na memória da API e recomeça a cada deploy.
- **Limpeza:** todo dia às 06h30 UTC (03h30 em Brasília), o worker apaga os desafios vencidos há mais de 1 dia, usados ou não. No log do worker:

| Resultado | Quer dizer |
|---|---|
| `challenge-cleanup …: N removed` | N desafios velhos apagados. Um número muito maior que o de entradas do dia indica alguém chamando a rota sem parar |
| `challenge-cleanup … try N failed: …` | a limpeza falhou e é tentada de novo em alguns minutos. Um dia perdido não faz mal: a do dia seguinte apaga também essas linhas |

## Trocar a senha da aplicação

Mudar `APP_DB_PASSWORD` no `.env` do servidor e fazer o deploy de novo. O `migrate` aplica a senha nova ao `partneroj_api` antes de a API subir.

A `POSTGRES_PASSWORD` só é lida quando o volume do banco está vazio. Para trocá-la depois, use `ALTER ROLE partneroj PASSWORD '...'` no `psql` e atualize o `.env`.

## Comandos úteis

```sh
# estado dos serviços
ssh partneroj 'cd ~/partneroj && docker compose -f infra/production/compose.yml ps'
# logs da API em tempo real
ssh partneroj 'cd ~/partneroj && docker compose -f infra/production/compose.yml logs -f api'
# psql como dono das tabelas
ssh -t partneroj 'cd ~/partneroj && docker compose -f infra/production/compose.yml exec postgres psql -U partneroj'
```

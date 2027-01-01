# Bloco 6: marco de portfólio

Desenho aprovado em 30/12/2026. O bloco segue em modo normal: o quiz do fechamento do bloco 5B terminou em 3/5 ([registro](horas.md), [ADR 0003](adr/0003-uso-de-ia-no-desenvolvimento.md)). Estimativa do plano: 18 h.

## Objetivo

Um recrutador abre um link e vê o sistema funcionando em 30 segundos, sem clonar o repositório e sem passkey.

| Assunto | O que já existe | O que falta |
| --- | --- | --- |
| Demo | Isolamento por sociedade, testado em todas as rotas | Modo demo, dados fictícios, infraestrutura e reset |
| Documentação | ADRs e a API publicada com o Scalar | README com a demo, GIF e vídeo |
| Testes | Vitest e Testcontainers | Testes E2E com Playwright |
| Métricas | Relatórios do projeto | Relatório de uso |

## Como funciona a demo

Em `demo.partneroj.com.br`, a primeira tela tem o botão **Entrar como visitante**. Cada toque cria uma sociedade fictícia nova, **Obra Exemplo**, e abre a sessão nela. Assim um visitante não vê o que outro fez nem encontra a votação já gasta.

A sociedade nasce com:

- três pessoas: o visitante (sócio) e dois administradores fictícios, porque toda sociedade exige dois;
- um projeto de obra com contas, categorias e lançamentos de quatro meses, com datas relativas ao dia da entrada;
- comprovantes fictícios já anexados a alguns gastos;
- uma votação aberta em que os outros dois já votaram, faltando o visitante. A sociedade decide por unanimidade: com maioria, os dois votos já a encerrariam.

O app não registra gasto pago por uma conta, então os gastos saem do bolso, e as contas mostram aportes, transferência e reembolso.

O visitante é sócio, não administrador. Ele lança, contesta, vota e vê saldos, relatórios e acerto. Não vê **Membros** nem **Contas e categorias** e não anuncia o acerto.

## Regras para a implementação

- **A demo nunca toca a produção.** Banco, volume de arquivos, segredos e rede são próprios. A API da demo não alcança o Postgres da produção.
- **A rota de visitante só existe na demo.** Ela só é registrada quando a API sobe em modo demo. Um teste confere que, sem a variável, a rota responde 404. A API só sobe em modo demo se o `PUBLIC_URL` for `demo.…` ou `localhost` ([ADR 0010](adr/0010-login-de-visitante-na-demo.md)).
- **Um só código.** O web pergunta à API se está na demo e só então mostra o botão. Não há build separado.
- **Desligado na demo:** envio de arquivos (a API recusa), push (sem chaves VAPID e sem worker), registro de passkey e convites. Os cartões dessas funções não aparecem.
- **Sem worker.** A votação vencida já é encerrada na leitura.
- **Os dados passam pelas funções do `db`,** as mesmas que a API usa, para as regras valerem também na semente.
- **Limite de criação.** A rota tem limite por endereço e um teto de sociedades por dia, para um robô não encher o disco.
- **Alerta de disco.** O visitante lança sem limite até o reset, e o disco é o mesmo da produção: o Uptime Kuma avisa quando ele passa de 80%.
- **Reset diário.** Um timer apaga o banco e os arquivos da demo e sobe tudo de novo. Lançamento é imutável, então apagar linha por linha não é opção.

## Infraestrutura

Segundo projeto do Compose na mesma VPS, com `api`, `postgres` e a preparação do banco. O Caddy da produção é o único nas portas 80 e 443: ele ganha um bloco para o endereço da demo, serve o mesmo web e repassa `/api` por uma rede do Docker que liga só ele e a API da demo.

Antes de subir, conferir a memória livre da VPS. O registro DNS é criado pelo autor.

## Relatório de uso

Só para o administrador, por sociedade, somando todos os projetos: número de lançamentos (o estornado e o estorno não contam), valor registrado (soma dos gastos, com os estornos abatidos, em centavos como texto) e meses de competência com lançamento. A disponibilidade vem do Uptime Kuma, anotada à mão.

Os números só entram no README quando houver uso real. A obra começa em janeiro de 2027.

## PRs, em ordem

Quem fechar um item marca a caixa e anota o número do PR aqui. Cada item com tela tem um roteiro de teste manual.

- [x] **1. Semente da Obra Exemplo.** Só `db`, com os arquivos fictícios. Testar que os saldos fecham e que a votação fica esperando o voto do visitante.
- [x] **2. Modo demo.** `api` e `web`: rota de visitante, botão, funções desligadas e ADR sobre o login sem passkey. [Roteiro](teste-manual-bloco-6-item-2.md).
- [x] **3. Infraestrutura da demo.** Compose, Caddy, deploy, reset diário, alertas no Uptime Kuma e [`docs/operacao.md`](operacao.md#demo).
- [x] **4. Relatório de uso.** `db`, `contracts`, `api` e uma seção na tela de relatórios. Testar o acesso de outra sociedade e de quem não é administrador. [Roteiro](teste-manual-bloco-6-item-4.md).
- [x] **5. Testes E2E.** Playwright no CI, com a API em modo demo: entrar, lançar um gasto e votar. Conferir cedo se o cookie `__Host-` funciona em `http://localhost`. (PR #214)
- [x] **6. README e vídeo.** Link da demo no topo, GIF e 3 bullets; stack atual no lugar da planejada. O vídeo, de 80 s, foi produzido com IA a partir de gravações do app real na demo local. (README e GIF no PR #215; vídeo no PR #216.)

## Fora do bloco

- Os itens opcionais dos blocos 7 e 8 (NF-e, auditoria por hash, IA).
- Escolher foto de recibo ao lançar na demo, como o plano previa: os comprovantes já vêm anexados.
- O teste com os sócios, que fica para a v1.0.

## Pronto quando

- Numa janela anônima, no celular, se chega aos saldos em até 30 segundos a partir do link.
- O que um visitante faz não aparece para outro, e some depois do reset.
- A produção responde 404 na rota de visitante.
- O CI está verde, com os testes E2E.
- O fechamento de bloco do [`AGENTS.md`](../AGENTS.md) foi feito.

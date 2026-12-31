# 0010. Login de visitante, só na demo

- Status: aceito
- Data: 2026-12-31

## Contexto

O [bloco 6](../bloco-6.md) pede que um recrutador veja o sistema funcionando em 30 segundos. O app só tem duas entradas, o convite e a passkey, e nenhuma serve para um desconhecido. Uma entrada sem autenticação é o oposto do resto do sistema, e ligada na produção daria acesso a qualquer um.

## Opções consideradas

1. **Um convite fixo publicado no README:** o convite é de uso único e expira, então seria preciso afrouxar as regras de convite, que a produção usa.
2. **Um build separado do app:** dois códigos para manter e testar.
3. **Rotas que só existem em modo demo:** o mesmo código, com a entrada ligada por configuração.

## Decisão

A opção 3.

- `DEMO_MODE=true` registra `GET /demo` e `POST /auth/demo/enter`. Sem a variável, as rotas não existem.
- A API **não sobe** se o modo demo estiver ligado em um endereço que não seja `demo.…` ou `localhost`, nem com um valor diferente de `true`. A lista do que é permitido é mais segura que proibir só o endereço da produção.
- Cada entrada cria uma sociedade fictícia nova. O visitante é sócio, nunca administrador.
- Há limite de entradas por endereço e de sociedades por dia.
- Envio de arquivo, registro de passkey e push são recusados.

## Consequências

- A demo precisa de banco, arquivos e rede próprios, sem acesso à produção. O modo demo não separa dados; a infraestrutura separa.
- Quem mexer nas rotas de entrada precisa manter o teste que confere que elas não existem fora da demo.

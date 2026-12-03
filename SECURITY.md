# 🔒 Política de segurança

## Escopo

O Itsuki AI foi projetado para **uso local**. Ele não inclui autenticação de usuários e não deve ser exposto diretamente à internet.

## Versões suportadas

| Versão | Suporte |
|---|---|
| `main` (1.x) | ✅ |
| versões antigas | ❌ |

## Reportando uma vulnerabilidade

**Não abra uma issue pública para vulnerabilidades.**

- Use o [Private Vulnerability Reporting](https://github.com/zerolimites0001-web/itsuki/security/advisories/new) do GitHub, ou
- Envie um e-mail para o mantenedor com:
  - descrição do problema;
  - passos de reprodução (PoC, se possível);
  - impacto estimado;
  - versão/commit afetado.

Retornamos em até **72 horas** com uma confirmação e um plano de correção.

## Boas práticas ao rodar

- Rode apenas em `localhost` ou em uma rede confiável.
- Nunca faça commit do arquivo `.env` preenchido.
- Trate as chaves de API como senhas e revogue-as se vazarem.
- Mantenha Node.js e dependências atualizados (`npm audit`).
- Anexos e histórico de chats ficam em disco: cuide do backup e das permissões da pasta.

Obrigada por ajudar a manter o projeto seguro 💜

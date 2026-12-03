# 🤝 Contribuindo com o Itsuki AI

Obrigado pelo interesse! Este é um projeto pequeno e experimental — issues, ideias e pull requests são muito bem-vindos.

## Antes de abrir uma issue

1. Procure nas [issues existentes](https://github.com/zerolimites0001-web/itsuki/issues) para evitar duplicatas.
2. Verifique se você está na versão mais recente da branch `main`.
3. Reproduza o problema com o mínimo de passos possível.

Use os templates disponíveis em **New issue** — eles ajudam a entender o contexto rapidinho.

## Fluxo de pull request

```bash
git clone https://github.com/zerolimites0001-web/itsuki.git
cd itsuki
npm ci
git checkout -b feat/minha-melhoria
```

1. Mantenha o escopo pequeno e focado em um único assunto.
2. Siga o estilo do código existente (ESM, 2 espaços, sem ponto e vírgula supérfluo).
3. Rode `npm run check` antes de enviar.
4. Descreva **o que** mudou e **por quê** no PR.

### Convenção de commits

Seguimos [Conventional Commits](https://www.conventionalcommits.org/pt-br/):

```
feat: adiciona seletor de modelo na barra lateral
fix: corrige streaming interrompido em respostas longas
docs: atualiza instruções de instalação
refactor: separa roteamento de ferramentas
chore: atualiza dependências
```

## O que evitar

- Commitar `.env`, chaves, histórico de chats ou qualquer dado pessoal.
- Enviar `node_modules/` ou artefatos de build.
- Grandes refatorações sem discussão prévia em uma issue.

## Licença

Ao contribuir, você concorda que sua contribuição será distribuída sob a [Licença MIT](LICENSE).

---

Dúvidas? Abra uma issue com a label **question** — respondemos com carinho 🌸

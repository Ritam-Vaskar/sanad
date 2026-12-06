FROM node:20-alpine

RUN npm install -g pnpm@12.3.4

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc ./
COPY apps/web/package.json ./apps/web/
COPY services/credential/package.json ./services/credential/

RUN pnpm install --frozen-lockfile --filter sanad-web

COPY apps/web ./apps/web
COPY shared ./shared

ENV NEXT_PUBLIC_API_MODE=mock
ENV HOSTNAME=0.0.0.0

EXPOSE 3000

CMD ["pnpm", "--filter", "sanad-web", "exec", "next", "dev", "--hostname", "0.0.0.0"]

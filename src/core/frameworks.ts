import type { Category, Framework } from '../shared/types';
import { basename } from './command';

interface Rule {
  name: string;
  category: Category;
  /** Tested against the command line of the server and of what was typed. */
  command?: RegExp;
  /** A package.json dependency, considered only for JavaScript runtimes. */
  dependency?: string;
  /** A file in the project root. */
  file?: string;
}

/** Matches a program name as a path segment or word: `/bin/vite`, `vite dev`. */
function program(names: string): RegExp {
  return new RegExp(`(^|[\\s/])(${names})(\\.(c|m)?js)?($|[\\s:@])`, 'i');
}

const rule = (category: Category, name: string, command: RegExp): Rule => ({
  name,
  category,
  command,
});
const dep = (category: Category, name: string, dependency: string): Rule => ({
  name,
  category,
  dependency,
});

/** Ordered: the first match wins, so specific tools come before the runtimes they run on. */
const COMMAND_RULES: Rule[] = [
  // Databases, queues and infrastructure
  rule('database', 'PostgreSQL', program('postgres|postmaster')),
  rule('database', 'MySQL', program('mysqld')),
  rule('database', 'MariaDB', program('mariadbd')),
  rule('database', 'Redis', program('redis-server')),
  rule('database', 'Valkey', program('valkey-server')),
  rule('database', 'MongoDB', program('mongod|mongos')),
  rule('database', 'Memcached', program('memcached')),
  rule('database', 'Elasticsearch', /org\.elasticsearch/),
  rule('database', 'OpenSearch', /org\.opensearch/),
  rule('database', 'ClickHouse', program('clickhouse(-server)?')),
  rule('database', 'CockroachDB', program('cockroach')),
  rule('database', 'Cassandra', /org\.apache\.cassandra/),
  rule('database', 'CouchDB', /couchdb/i),
  rule('database', 'Neo4j', /org\.neo4j/),
  rule('database', 'InfluxDB', program('influxd')),
  rule('database', 'Meilisearch', program('meilisearch')),
  rule('database', 'Typesense', program('typesense-server')),
  rule('database', 'Qdrant', program('qdrant')),
  rule('database', 'SurrealDB', program('surreal')),
  rule('database', 'MinIO', program('minio')),
  rule('database', 'PocketBase', program('pocketbase')),
  rule('database', 'RabbitMQ', /rabbit(mq)?[-_/ ]/i),
  rule('database', 'Kafka', /kafka\.Kafka/),
  rule('database', 'ZooKeeper', /QuorumPeerMain/),
  rule('database', 'NATS', program('nats-server')),
  rule('database', 'etcd', program('etcd')),
  rule('database', 'Consul', program('consul')),
  rule('database', 'Vault', program('vault')),
  rule('tool', 'Temporal', program('temporal(-server)?')),
  rule('tool', 'Prometheus', program('prometheus')),
  rule('tool', 'Grafana', program('grafana(-server)?')),
  // Web servers and proxies
  rule('tool', 'nginx', program('nginx')),
  rule('tool', 'Apache', program('httpd')),
  rule('tool', 'Caddy', program('caddy')),
  rule('tool', 'Traefik', program('traefik')),
  rule('tool', 'HAProxy', program('haproxy')),
  rule('tool', 'PHP-FPM', /php-fpm/),
  rule('tool', 'dnsmasq', program('dnsmasq')),
  rule('tool', 'Ollama', program('ollama')),
  rule('tool', 'LM Studio', /LM Studio|lmstudio/),
  rule('tool', 'Jupyter', /jupyter(-(lab|notebook|server))?/),
  rule('tool', 'Mailpit', program('mailpit')),
  rule('tool', 'MailHog', program('mailhog')),
  rule('tool', 'ngrok', program('ngrok')),
  rule('tool', 'cloudflared', program('cloudflared')),
  // JavaScript tools
  rule('web', 'Next.js', /next-server|(^|[\s/])next (dev|start)|\/next\/dist\//),
  rule('web', 'Nuxt', program('nuxt|nuxi')),
  rule('web', 'Astro', program('astro')),
  rule('web', 'Remix', program('remix|remix-serve')),
  rule('web', 'SvelteKit', /svelte-kit/),
  rule('web', 'Storybook', /storybook/),
  rule('web', 'Gatsby', program('gatsby')),
  rule('web', 'Docusaurus', program('docusaurus')),
  rule('web', 'VitePress', program('vitepress')),
  rule('web', 'Eleventy', program('eleventy')),
  rule('web', 'Angular', /(^|[\s/])ng (serve|s)\b|@angular\/cli/),
  rule('web', 'Vue CLI', /vue-cli-service/),
  rule('web', 'Create React App', /react-scripts/),
  rule('web', 'Expo', program('expo')),
  rule('web', 'Metro', /react-native (start)|(^|[\s/])metro\b/),
  rule('web', 'Parcel', program('parcel')),
  rule('web', 'webpack', /webpack(-dev-server| serve)/),
  rule('web', 'Rspack', program('rspack|rsbuild')),
  rule('web', 'Vite', program('vite')),
  rule('web', 'Wrangler', /wrangler|workerd/),
  rule('web', 'Netlify Dev', /netlify dev|netlify-cli/),
  rule('web', 'Vercel Dev', /vercel dev/),
  rule('web', 'Firebase Emulators', /firebase.*emulators|cloud-firestore-emulator/),
  rule('web', 'Supabase', program('supabase')),
  rule('backend', 'json-server', program('json-server')),
  rule('web', 'serve', /\/serve\/build\/main|(^|\/)(serve|http-server|live-server)($|\s)/),
  rule('backend', 'NestJS', /nest start/),
  rule('backend', 'Strapi', program('strapi')),
  rule('backend', 'Prisma Studio', /prisma studio/),
  rule('tool', 'Drizzle Studio', /drizzle-kit studio/),
  // Python
  rule('backend', 'Django', /manage\.py runserver|django-admin runserver/),
  rule('backend', 'Uvicorn', program('uvicorn')),
  rule('backend', 'Hypercorn', program('hypercorn')),
  rule('backend', 'Gunicorn', /gunicorn/),
  rule('backend', 'Flask', /(^|[\s/])flask(\s|$).*run|-m flask/),
  rule('backend', 'FastAPI', /fastapi (dev|run)/),
  rule('web', 'Streamlit', program('streamlit')),
  rule('web', 'Gradio', program('gradio')),
  rule('web', 'MkDocs', program('mkdocs')),
  rule('backend', 'Celery Flower', /celery.*flower/),
  rule('backend', 'Python HTTP server', /-m (http\.server|SimpleHTTPServer)/),
  // Ruby, PHP, JVM, others
  rule('backend', 'Rails', /(^|[\s/])rails (s|server)\b|bin\/rails/),
  rule('backend', 'Puma', /(^|[\s/])puma\b/),
  rule('backend', 'Unicorn', /(^|[\s/])unicorn\b/),
  rule('web', 'Jekyll', program('jekyll')),
  rule('backend', 'Laravel', /artisan serve/),
  rule('backend', 'Symfony', /symfony (server:start|serve)/),
  rule('backend', 'PHP server', /(^|[\s/])php[\d.]* .*-S /),
  rule('backend', 'Spring Boot', /spring-?boot|SpringApplication/i),
  rule('backend', 'Gradle', /org\.gradle/),
  rule('backend', 'Tomcat', /org\.apache\.catalina/),
  rule('backend', 'Jetty', /org\.eclipse\.jetty/),
  rule('backend', 'Quarkus', /quarkus/i),
  rule('backend', 'Phoenix', /mix phx\.server|phx\.server/),
  rule('web', 'Hugo', program('hugo')),
  rule('web', 'Zola', /(^|[\s/])zola serve/),
  rule('web', 'Trunk', /(^|[\s/])trunk serve/),
  rule('web', 'Flutter', /flutter(_tools)?.* run/),
  rule('tool', 'Godot', program('godot')),
  rule('tool', 'Android Debug Bridge', /(^|[\s/])adb\s.*(fork-server|nodaemon)/),
];

const DEPENDENCY_RULES: Rule[] = [
  dep('web', 'Next.js', 'next'),
  dep('web', 'Nuxt', 'nuxt'),
  dep('web', 'Astro', 'astro'),
  dep('web', 'Remix', '@remix-run/dev'),
  dep('web', 'SvelteKit', '@sveltejs/kit'),
  dep('web', 'Gatsby', 'gatsby'),
  dep('backend', 'NestJS', '@nestjs/core'),
  dep('web', 'Angular', '@angular/core'),
  dep('backend', 'AdonisJS', '@adonisjs/core'),
  dep('backend', 'Strapi', '@strapi/strapi'),
  dep('backend', 'Fastify', 'fastify'),
  dep('backend', 'Hono', 'hono'),
  dep('backend', 'Koa', 'koa'),
  dep('backend', 'Express', 'express'),
  dep('web', 'Vite', 'vite'),
  dep('backend', 'Socket.IO', 'socket.io'),
];

const FILE_RULES: Rule[] = [
  { name: 'Django', category: 'backend', file: 'manage.py' },
  { name: 'Rails', category: 'backend', file: 'config/application.rb' },
  { name: 'Laravel', category: 'backend', file: 'artisan' },
  { name: 'Phoenix', category: 'backend', file: 'mix.exs' },
];

const RUNTIMES: [RegExp, string][] = [
  [/^(node|nodejs)$/, 'Node.js'],
  [/^bun$/, 'Bun'],
  [/^deno$/, 'Deno'],
  [/^python[\d.]*$/i, 'Python'],
  [/^ruby[\d.]*$/, 'Ruby'],
  [/^php[\d.]*$/, 'PHP'],
  [/^java$/, 'Java'],
  [/^dotnet$/, '.NET'],
  [/^beam\.smp$/, 'Erlang'],
];

export const FRAMEWORK_COUNT = new Set(
  [...COMMAND_RULES, ...DEPENDENCY_RULES, ...FILE_RULES].map((r) => r.name),
).size;

export function detectFramework(input: {
  commands: readonly string[];
  exe: string;
  dependencies: readonly string[];
  hasFile: (name: string) => boolean;
}): Framework | undefined {
  const { commands, exe, dependencies, hasFile } = input;
  const found = ({ name, category }: Rule): Framework => ({ name, category });

  const byCommand = COMMAND_RULES.find((r) => commands.some((c) => r.command?.test(c)));
  if (byCommand) return found(byCommand);

  const runtime = RUNTIMES.find(([pattern]) => pattern.test(basename(exe)))?.[1];
  if (runtime === 'Node.js' || runtime === 'Bun') {
    const byDependency = DEPENDENCY_RULES.find((r) => dependencies.includes(r.dependency ?? ''));
    if (byDependency) return found(byDependency);
  }
  if (!runtime) return undefined;
  const byFile = FILE_RULES.find((r) => hasFile(r.file ?? ''));
  return byFile ? found(byFile) : { name: runtime, category: 'runtime' };
}

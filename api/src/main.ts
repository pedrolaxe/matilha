import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = configureApp(app);
  const port = config.get('API_PORT', { infer: true });
  const host = config.get('API_HOST', { infer: true });
  await (host ? app.listen(port, host) : app.listen(port));
}
await bootstrap();

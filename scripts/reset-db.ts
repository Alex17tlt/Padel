import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { resetClubData } from '../server/db.js';

const forced = process.argv.includes('--yes');

if (!forced) {
  const rl = readline.createInterface({ input, output });
  const answer = (
    await rl.question(
      'Это удалит игроков, турниры и статистику. Копия сохранится в data/backups.\nВведите СБРОС: '
    )
  ).trim();
  rl.close();
  if (answer.toLocaleUpperCase('ru-RU') !== 'СБРОС') {
    console.log('Отменено. База не изменена.');
    process.exit(0);
  }
}

const result = resetClubData();
console.log('Клуб очищен.');
console.log(`Копия: ${result.backupFile}`);
console.log(
  `Удалено игроков: ${result.deleted.players}, турниров: ${result.deleted.tournaments}, матчей: ${result.deleted.matches}`
);

const path = require('path');
const { PageController } = require('./page-controller');
const { ScriptRunner } = require('./script-runner');

class BatchScheduler {
  constructor(browser, globalOptions = {}) {
    this._browser = browser;
    this._globalOptions = globalOptions;
    this._results = [];
    this._progress = { total: 0, completed: 0, failed: 0 };
  }

  async run(jobs, concurrency = 3) {
    const list = Array.isArray(jobs) ? jobs : [jobs];
    this._results = new Array(list.length);
    this._progress.total = list.length;
    this._progress.completed = 0;
    this._progress.failed = 0;

    console.log(`\n批量调度: ${list.length} 个任务, 并发数: ${concurrency}\n`);

    const startTime = Date.now();

    await this._runWithSemaphore(list, concurrency, async (job, index) => {
      const jobStart = Date.now();
      const label = job.label || job.name || path.basename(job.script);
      const scriptPath = path.resolve(job.script);

      console.log(`[${index + 1}/${list.length}] ▶ 开始: ${label}`);

      const pageController = new PageController(this._browser);

      try {
        await pageController.createPage({
          httpFilter: job.options?.blockFilter || this._globalOptions.blockFilter || null,
          extraHeaders: job.options?.extraHeaders || this._globalOptions.extraHeaders || null,
          timeout: job.options?.timeout || this._globalOptions.timeout || 60000,
          userAgent: job.options?.userAgent,
          viewport: job.options?.viewport,
        });

        const targetUrl = job.url || job.options?.url;
        if (targetUrl) {
          await pageController.navigate(targetUrl, {
            waitUntil: job.options?.waitUntil || this._globalOptions.waitUntil || 'networkidle',
            timeout: job.options?.timeout || this._globalOptions.timeout || 60000,
          });
        }

        const runner = new ScriptRunner(pageController);
        const result = await runner.executeScript(scriptPath, {
          ...job.options,
          url: targetUrl,
        });

        const elapsed = ((Date.now() - jobStart) / 1000).toFixed(1);
        this._results[index] = result;
        this._progress.completed++;

        console.log(`[${index + 1}/${list.length}] ✓ 完成: ${label} (${elapsed}s)`);

        return result;
      } catch (err) {
        const elapsed = ((Date.now() - jobStart) / 1000).toFixed(1);
        this._progress.failed++;

        const errorResult = {
          success: false,
          script: scriptPath,
          label,
          url: job.url || '',
          error: err.message,
          timestamp: Date.now(),
        };

        this._results[index] = errorResult;

        console.error(`[${index + 1}/${list.length}] ✗ 失败: ${label} (${elapsed}s) - ${err.message}`);

        return errorResult;
      } finally {
        await pageController.close();
      }
    });

    const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);

    console.log(`\n======= 批量调度完成 =======`);
    console.log(`  总计: ${this._progress.total} 个任务`);
    console.log(`  成功: ${this._progress.completed} 个`);
    console.log(`  失败: ${this._progress.failed} 个`);
    console.log(`  耗时: ${totalTime}s\n`);

    return {
      success: this._progress.failed === 0,
      total: this._progress.total,
      completed: this._progress.completed,
      failed: this._progress.failed,
      totalTime: `${totalTime}s`,
      results: this._results,
    };
  }

  async _runWithSemaphore(items, limit, fn) {
    const executing = new Set();

    for (const [index, item] of items.entries()) {
      const promise = fn(item, index).finally(() => {
        executing.delete(promise);
      });
      executing.add(promise);

      if (executing.size >= limit) {
        await Promise.race(executing);
      }
    }

    await Promise.all(executing);
  }
}

module.exports = { BatchScheduler };

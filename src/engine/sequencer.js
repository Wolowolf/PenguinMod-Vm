const Timer = require('../util/timer');
const Thread = require('./thread');
const compilerExecute = require('../compiler/jsexecute');

/**
 * Profiler frame name for stepping a single thread.
 * @const {string}
 */
const stepThreadProfilerFrame = 'Sequencer.stepThread';

/**
 * Profiler frame name for the inner loop of stepThreads.
 * @const {string}
 */
const stepThreadsInnerProfilerFrame = 'Sequencer.stepThreads#inner';

/**
 * Profiler frame ID for stepThreadProfilerFrame.
 * @type {number}
 */
let stepThreadProfilerId = -1;

/**
 * Profiler frame ID for stepThreadsInnerProfilerFrame.
 * @type {number}
 */
let stepThreadsInnerProfilerId = -1;

/**
 * Desktop fork (section 502): a script paused by the warp timer is reported when it took at least this much of the
 * frame itself (ms).
 * @const {number}
 */
const LONG_SCRIPT_MS = 100;

/**
 * Desktop fork (section 502): with at most this many threads the editor reads the clock before each one (some 0.07
 * microseconds each); with more only in a frame after one with an unclear pause (pmPausedLate).
 * @const {number}
 */
const TIMED_THREADS = 100;

class Sequencer {
    constructor (runtime) {
        /**
         * A utility timer for timing thread sequencing.
         * @type {!Timer}
         */
        this.timer = new Timer();

        /**
         * Reference to the runtime owning this sequencer.
         * @type {!Runtime}
         */
        this.runtime = runtime;

        this.activeThreadIndex = null;
        this.activeThread = null;

        // Desktop fork (section 250): false while none of the four per-thread events
        // (BEFORE/AFTER_THREAD_CONSIDERED, BEFORE/AFTER_THREAD_STEP) has a listener, so the
        // thread loop skips their lookups. Recomputed at the start of every pass over the
        // threads; a listener added mid-pass turns it on at once through 'newListener'.
        this.pmThreadEvents = false;
        if (runtime && typeof runtime.on === 'function') {
            runtime.on('newListener', name => {
                if (name === 'BEFORE_THREAD_CONSIDERED' || name === 'AFTER_THREAD_CONSIDERED' ||
                    name === 'BEFORE_THREAD_STEP' || name === 'AFTER_THREAD_STEP') {
                    this.pmThreadEvents = true;
                }
            });
        }

        // Desktop fork (section 502): scripts the warp timer paused in this frame because they took long (null: none);
        // passes over the threads so far; whether the clock is read before each thread of this frame, whether
        // the next one has to, and what it said before the running thread.
        this.pmLate = null;
        this.pmPass = 0;
        this.pmTimed = false;
        this.pmTimeNext = false;
        this.pmThreadStart = 0;
    }

    /**
     * Most ticks stepThreads runs between two reads of the clock (sections 251 and 491), only in turbo mode: outside it
     * a frame is one tick. When the work turns heavy in the middle of a frame, up to this many heavy ticks run before
     * the frame ends: 8 keeps most of the speed of 64 (docs/BENCH-BASELINE.md "Scheduler clock limit").
     * @type {number}
     */
    static get MAX_ITERATIONS_PER_TIME_CHECK () {
        return 8;
    }

    /**
     * Step through all threads in `this.runtime.threads`, running them in order.
     * @return {Array.<!Thread>} List of inactive threads after stepping.
     */
    stepThreads () {
        // Work time is 75% of the thread stepping interval.
        const WORK_TIME = 0.75 * this.runtime.currentStepTime;
        // For compatibility with Scatch 2, update the millisecond clock
        // on the Runtime once per step (see Interpreter.as in Scratch 2
        // for original use of `currentMSecs`)
        this.runtime.updateCurrentMSecs();
        // Start counting toward WORK_TIME.
        this.timer.start();
        this.pmTimed = this.pmTimeNext ||
            (this.runtime.threads.length <= TIMED_THREADS && !!this.runtime._events.PM_WARP_PAUSE);
        this.pmTimeNext = false;
        // Count of active threads.
        let numActiveThreads = Infinity;
        // Whether `stepThreads` has run through a full single tick.
        let ranFirstTick = false;
        const doneThreads = [];
        // Desktop fork (section 251): the clock is read every few ticks, not after each one (as in TurboWarp).
        let iterationsUntilTimeCheck = 1;
        let iterationsSinceTimeCheck = 0;
        let elapsedAtLastTimeCheck = 0;
        // Conditions for continuing to stepping threads:
        // 1. We must have threads in the list, and some must be active.
        // 2. Time elapsed must be less than WORK_TIME (checked at the end of a tick, adaptively).
        // 3. Either turbo mode, or the first tick of this frame.
        // Desktop fork (section 363): outside turbo mode every script runs one tick per frame,
        // shown or hidden, instead of repeating until something visible asks for a redraw.
        while (this.runtime.threads.length > 0 &&
               numActiveThreads > 0 &&
               (this.runtime.turboMode || !ranFirstTick)) {
            if (this.runtime.profiler !== null) {
                if (stepThreadsInnerProfilerId === -1) {
                    stepThreadsInnerProfilerId = this.runtime.profiler.idByName(stepThreadsInnerProfilerFrame);
                }
                this.runtime.profiler.start(stepThreadsInnerProfilerId);
            }

            numActiveThreads = 0;
            this.pmPass++;
            let stoppedThread = false;
            // Attempt to run each thread one time.
            const threads = this.runtime.threads;
            this.runtime.emit('BEFORE_TICK', threads);
            // Desktop fork (section 250): decide once per pass whether the per-thread events have listeners.
            const events = this.runtime._events;
            this.pmThreadEvents = !!(events.BEFORE_THREAD_CONSIDERED || events.AFTER_THREAD_CONSIDERED ||
                events.BEFORE_THREAD_STEP || events.AFTER_THREAD_STEP);
            // Desktop fork (section 252): a local loop index; activeThreadIndex has no reader and stays null.
            for (let i = 0; i < threads.length; i++,
                 this.pmThreadEvents && this.runtime._events.AFTER_THREAD_CONSIDERED &&
                 this.runtime.emit('AFTER_THREAD_CONSIDERED', this.activeThread)) {
                const activeThread = this.activeThread = threads[i];
                // Desktop fork (section 169): these four events fire per script per frame; emit makes an array even with no listener.
                if (this.pmThreadEvents && this.runtime._events.BEFORE_THREAD_CONSIDERED) {
                    this.runtime.emit('BEFORE_THREAD_CONSIDERED', activeThread);
                }
                // Check if the thread is done so it is not executed.
                if (activeThread.stack.length === 0 ||
                    activeThread.status === Thread.STATUS_DONE) {
                    // Finished with this thread.
                    stoppedThread = true;
                    continue;
                }
                if (activeThread.status === Thread.STATUS_PAUSED) {
                    if (activeThread.timer && !activeThread.timer._pausedTime) {
                        activeThread.timer.pause();
                    }
                    continue;
                }
                if (activeThread.status === Thread.STATUS_YIELD_TICK &&
                    !ranFirstTick) {
                    // Clear single-tick yield from the last call of `stepThreads`.
                    activeThread.status = Thread.STATUS_RUNNING;
                }
                if (activeThread.status === Thread.STATUS_RUNNING ||
                    activeThread.status === Thread.STATUS_YIELD) {
                    // Normal-mode thread: step.
                    if (this.runtime.profiler !== null) {
                        if (stepThreadProfilerId === -1) {
                            stepThreadProfilerId = this.runtime.profiler.idByName(stepThreadProfilerFrame);
                        }

                        // Increment the number of times stepThread is called.
                        this.runtime.profiler.increment(stepThreadProfilerId);
                    }
                    try {
                        this.stepThread(activeThread);
                    } catch (error) {
                        this.pmThreadFailed(activeThread, error);
                    }
                }
                if (activeThread.status === Thread.STATUS_RUNNING) {
                    numActiveThreads++;
                }
                // Check if the thread completed while it just stepped to make
                // sure we remove it before the next iteration of all threads.
                if (activeThread.stack.length === 0 ||
                    activeThread.status === Thread.STATUS_DONE) {
                    // Finished with this thread.
                    stoppedThread = true;
                }
            }
            this.runtime.emit('AFTER_TICK', threads);
            // We successfully ticked once. Prevents running STATUS_YIELD_TICK
            // threads on the next tick.
            ranFirstTick = true;

            if (this.runtime.profiler !== null) {
                this.runtime.profiler.stop();
            }

            // Filter inactive threads from `this.runtime.threads`.
            if (stoppedThread) {
                let nextActiveThread = 0;
                for (let i = 0; i < this.runtime.threads.length; i++) {
                    const thread = this.runtime.threads[i];
                    if (thread.stack.length !== 0 &&
                        thread.status !== Thread.STATUS_DONE) {
                        this.runtime.threads[nextActiveThread] = thread;
                        nextActiveThread++;
                    } else {
                        this.runtime.threadMap.delete(thread.getId());
                        this.runtime._pmThreadMapChanged = true;
                        thread.pmLeaveTarget();
                        doneThreads.push(thread);
                    }
                }
                this.runtime.threads.length = nextActiveThread;
            }

            // Read the clock only every few ticks: as many as fit in a quarter of the remaining
            // work time at the measured time per tick, at most MAX_ITERATIONS_PER_TIME_CHECK.
            iterationsSinceTimeCheck++;
            if (--iterationsUntilTimeCheck > 0) continue;
            const elapsed = this.timer.timeElapsed();
            // Written as !(<) so a WORK_TIME that is not a number stops at once, as before.
            if (!(elapsed < WORK_TIME)) break;
            const elapsedSinceLastTimeCheck = elapsed - elapsedAtLastTimeCheck;
            if (elapsedSinceLastTimeCheck > 0) {
                const perIteration = elapsedSinceLastTimeCheck / iterationsSinceTimeCheck;
                const affordable = Math.floor((WORK_TIME - elapsed) / (perIteration * 4));
                iterationsUntilTimeCheck = Math.min(Sequencer.MAX_ITERATIONS_PER_TIME_CHECK, Math.max(1, affordable));
            } else {
                iterationsUntilTimeCheck = Math.min(Sequencer.MAX_ITERATIONS_PER_TIME_CHECK, iterationsSinceTimeCheck * 2);
            }
            elapsedAtLastTimeCheck = elapsed;
            iterationsSinceTimeCheck = 0;
        }

        this.activeThread = null;
        if (this.pmLate !== null) this.pmReportLate();

        return doneThreads;
    }

    /**
     * Desktop fork (section 502): the warp timer pauses this thread (jsexecute.js readClock). It is reported when it
     * took long itself, not when it only runs after one that did. Among many threads a script whose blocks are slow reads
     * the clock too rarely to tell: then the next frame reads it before each thread (pmTimed), and the script is
     * reported at its next pause.
     * @param {!Thread} thread The thread.
     * @param {number} first What the clock said when the thread first read it in this pass.
     * @param {number} elapsed What it says now.
     */
    pmPausedLate (thread, first, elapsed) {
        // only the editor listens
        if (!this.runtime._events.PM_WARP_PAUSE || thread.updateMonitor) return;
        if (elapsed - (this.pmTimed ? this.pmThreadStart : first) < LONG_SCRIPT_MS) {
            this.pmTimeNext = true;
        } else if (this.pmLate === null) {
            this.pmLate = [thread];
        } else {
            this.pmLate.push(thread);
        }
    }

    /**
     * Desktop fork (section 502): tell the editor which scripts the warp timer paused: after the frame's scripts, so
     * that nothing it does runs in the middle of one.
     */
    pmReportLate () {
        const late = this.pmLate;
        this.pmLate = null;
        for (const thread of late) {
            this.runtime.emit('PM_WARP_PAUSE', {id: thread.topBlock, target: thread.target});
        }
    }

    /**
     * Step the requested thread for as long as necessary.
     * Desktop fork (section 402): every script runs compiled; one the compiler could not compile ends here.
     * @param {!Thread} thread Thread object to step.
     */
    stepThread (thread) {
        if (this.pmThreadEvents && this.runtime._events.BEFORE_THREAD_STEP) this.runtime.emit('BEFORE_THREAD_STEP', thread);
        if (this.pmTimed) this.pmThreadStart = this.timer.timeElapsed();
        if (thread.isCompiled) compilerExecute(thread);
        else this.retireThread(thread);
        if (this.pmThreadEvents && this.runtime._events.AFTER_THREAD_STEP) this.runtime.emit('AFTER_THREAD_STEP', thread);
    }

    /**
     * Desktop fork (section 215): a block of this script threw. Like a compiled script (jsgen.js wraps each one): the
     * error is logged and shown on the script (BLOCK_STACK_ERROR), and only this script stops. Before, the error left
     * the whole step, so every frame ended at this script: the scripts after it barely ran and the stage wasn't drawn.
     * @param {!Thread} thread The thread whose block threw.
     * @param {*} error What it threw.
     */
    pmThreadFailed (thread, error) {
        // eslint-disable-next-line no-console
        console.error(error);
        this.runtime.emit('BLOCK_STACK_ERROR', {
            id: thread.topBlock,
            value: String(error),
            // (section 365) the block that threw, and whether a clone ran it, for the editor's error comment
            block: thread.peekStack(),
            clone: !thread.target.isOriginal
        });
        this.retireThread(thread);
    }

    /**
     * Retire a thread in the middle, without considering further blocks.
     * @param {!Thread} thread Thread object to retire.
     */
    retireThread (thread) {
        thread.stack = [];
        thread.stackFrame = [];
        thread.requestScriptGlowInFrame = false;
        thread.status = Thread.STATUS_DONE;
        // Desktop fork (section 252): THREAD_FINISHED is emitted only when it has a listener (here and below).
        if (this.runtime._events.THREAD_FINISHED) this.runtime.emit('THREAD_FINISHED', thread);
        if (thread.isCompiled) {
            thread.procedures = null;
            thread.generator = null;
            thread.compiledFunction = null;
        }
    }
}

module.exports = Sequencer;

/**
 * Desktop fork (section 488): one load of a whole project (see VirtualMachine.loadProject). A newer load replaces it
 * at once, also when it hangs. From then on `check` stops it wherever it goes on, before it writes to the runtime, and what
 * it had made for its sprites is thrown away.
 */
class ProjectLoad {
    /**
     * @param {Runtime} runtime - the runtime it loads into
     * @param {number} turn - its place among all loads; the highest is the newest
     */
    constructor (runtime, turn) {
        this.runtime = runtime;
        this.turn = turn;
        this.cancelled = false;
        this._undo = [];
        /** Resolves when the load is cancelled. */
        this.whenCancelled = new Promise(resolve => {
            this._undo.push(resolve);
        });
        this._targets = [];
        this._costumes = [];
        this._soundBanks = [];
        this._undo.push(() => this._dispose());
    }

    /** Stops the code that calls it when the load was cancelled. */
    check () {
        if (this.cancelled) throw new Error('A newer project load replaced this one');
    }

    /** @param {Function} undo - run once if the load is cancelled */
    onCancel (undo) {
        this._undo.push(undo);
    }

    addTarget (target) {
        this._targets.push(target);
    }

    addSoundBank (soundBank) {
        if (soundBank) this._soundBanks.push(soundBank);
    }

    /**
     * @param {object} costume - a loaded costume; one that was still being read when the load was cancelled goes now
     * @returns {object} the same costume
     */
    addCostume (costume) {
        if (this.cancelled) this._destroySkins([costume]);
        else this._costumes.push(costume);
        return costume;
    }

    /** The runtime takes the sprites: a newer load clears them with the rest of the project. */
    handOver () {
        this._targets.length = this._soundBanks.length = this._costumes.length = 0;
    }

    cancel () {
        if (this.cancelled) return;
        this.cancelled = true;
        for (const undo of this._undo) undo();
        this._undo.length = 0;
    }

    _dispose () {
        for (const target of this._targets) {
            target.deleteMonitors();
            target.dispose();
        }
        for (const soundBank of this._soundBanks) soundBank.dispose();
        this._destroySkins(this._costumes);
        this.handOver();
    }

    _destroySkins (costumes) {
        this.runtime.pmCostumes.destroySkins([{getCostumes: () => costumes.filter(costume => costume)}]);
    }
}

module.exports = ProjectLoad;

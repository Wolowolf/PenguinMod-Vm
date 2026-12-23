class MouseWheel {
    constructor (runtime) {
        /**
         * Reference to the owning Runtime.
         * @type{!Runtime}
         */
        this.runtime = runtime;

        // pm: track scroll deltaY
        this.scrollDelta = 0;
        this.runtime.on("RUNTIME_STEP_END", () => {
            this.scrollDelta = 0;
        });
    }

    /**
     * Mouse wheel DOM event handler.
     * @param  {object} data Data from DOM event.
     */
    postData (data) {
        // pm: store scroll delta
        this.scrollDelta = data.deltaY;

        const scrollFields = {};
        if (data.deltaY < 0) {
            scrollFields.KEY_OPTION = 'up';
        } else if (data.deltaY > 0) {
            scrollFields.KEY_OPTION = 'down';
        } else {
            return;
        }

        // Desktop fork (section 486): started at the beginning of the next frame
        this.runtime.queueHats('event_whenmousescrolled', scrollFields);
    }

    // pm: expose scroll delta for sensing block
    getScrollDelta () {
        return this.scrollDelta;
    }
}

module.exports = MouseWheel;

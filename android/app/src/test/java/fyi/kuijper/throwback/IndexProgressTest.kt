package fyi.kuijper.throwback

import fyi.kuijper.throwback.engine.IndexPhase
import fyi.kuijper.throwback.engine.SourceStatus
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class IndexProgressTest {
    @Test fun onlyIntermediateValuesInTheSamePhaseAreLimitedToOnePerSecond() = runTest {
        fun scan(n: Int) = SourceStatus(IndexPhase.Scanning("map$n", n))
        val status = MutableStateFlow(scan(1))
        val seen = mutableListOf<SourceStatus>()
        backgroundScope.launch { status.forDisplay(testScheduler.timeSource).toList(seen) }
        runCurrent()
        status.value = scan(2)
        advanceTimeBy(900)
        status.value = scan(3)
        advanceTimeBy(100)
        assertEquals(listOf(scan(1)), seen)
        runCurrent()
        assertEquals(listOf(scan(1), scan(3)), seen)

        val failure = SourceStatus(IndexPhase.Failed(IOException()))
        for (next in listOf(scan(4), failure, scan(5), SourceStatus(IndexPhase.Finishing), SourceStatus())) {
            status.value = next
            runCurrent()
        }
        advanceTimeBy(2000)
        assertEquals(listOf(scan(1), scan(3), failure, scan(5), SourceStatus(IndexPhase.Finishing), SourceStatus()), seen)
    }
}
